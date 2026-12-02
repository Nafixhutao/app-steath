use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    process::Stdio,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::Duration,
};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::{
    process::Command,
    sync::{broadcast, Mutex, RwLock},
    time::sleep,
};

use crate::{
    app_server::AppServer,
    config::Config,
    events::{normalize_app_server, now_ms, AgentEvent},
    workspace::{validate_repo_url, DiffSummary, WorkspaceInfo, WorkspaceManager},
};

/// The durable part of a session. It is persisted as JSON next to the event log,
/// so the runtime can adopt its own sessions after a restart without a database
/// migration and without owning the platform's credentials.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionRecord {
    pub id: String,
    pub organization_id: String,
    pub user_id: String,
    pub title: String,
    pub repo_url: String,
    pub base_ref: String,
    pub branch: String,
    pub model: Option<String>,
    pub status: String,
    pub workspace: Option<WorkspaceInfo>,
    pub codex_thread_id: Option<String>,
    pub last_error: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
    pub last_seq: i64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateSessionInput {
    pub organization_id: String,
    pub user_id: String,
    pub title: String,
    pub repo_url: String,
    pub base_ref: String,
    pub branch: Option<String>,
    pub model: Option<String>,
}

pub struct SessionRuntime {
    record: Mutex<SessionRecord>,
    events_tx: broadcast::Sender<AgentEvent>,
    child_pid: Mutex<Option<i32>>,
    app_server: Mutex<Option<Arc<AppServer>>>,
    active_turn: Mutex<Option<ActiveTurn>>,
    last_usage: Mutex<Option<Value>>,
    busy: AtomicBool,
    interrupted: AtomicBool,
    write_lock: Mutex<()>,
    dir: PathBuf,
}

#[derive(Clone)]
struct ActiveTurn {
    thread_id: String,
    turn_id: String,
}

impl SessionRuntime {
    fn new(record: SessionRecord, dir: PathBuf) -> Self {
        let (events_tx, _) = broadcast::channel(2048);
        Self {
            record: Mutex::new(record),
            events_tx,
            child_pid: Mutex::new(None),
            app_server: Mutex::new(None),
            active_turn: Mutex::new(None),
            last_usage: Mutex::new(None),
            busy: AtomicBool::new(false),
            interrupted: AtomicBool::new(false),
            write_lock: Mutex::new(()),
            dir,
        }
    }

    async fn snapshot(&self) -> SessionRecord {
        self.record.lock().await.clone()
    }

    async fn emit(&self, kind: impl Into<String>, data: serde_json::Value) {
        let mut record = self.record.lock().await;
        record.last_seq += 1;
        let event = AgentEvent::new(record.last_seq, kind, data);
        record.updated_at = event.at;
        let line = match serde_json::to_string(&event) {
            Ok(line) => line,
            Err(_) => return,
        };
        let _guard = self.write_lock.lock().await;
        if let Err(error) = append_line(&self.dir.join("events.jsonl"), &line).await {
            eprintln!("agent-runtime: append event failed: {error}");
        }
        let _ = self.events_tx.send(event);
    }

    async fn set_status(&self, status: &str) {
        {
            let mut record = self.record.lock().await;
            record.status = status.to_string();
            record.updated_at = now_ms();
        }
        self.persist().await;
        self.emit("status", json!({ "status": status })).await;
    }

    async fn persist(&self) {
        let record = self.record.lock().await.clone();
        let path = self.dir.join("session.json");
        let contents = match serde_json::to_vec_pretty(&record) {
            Ok(contents) => contents,
            Err(error) => {
                eprintln!("agent-runtime: serialize session failed: {error}");
                return;
            }
        };
        let tmp = self.dir.join("session.json.tmp");
        if let Err(error) = tokio::fs::write(&tmp, contents).await {
            eprintln!("agent-runtime: write session failed: {error}");
            return;
        }
        if let Err(error) = tokio::fs::rename(&tmp, &path).await {
            eprintln!("agent-runtime: commit session failed: {error}");
        }
    }

    /// Codex names the thread in both the RPC reply and a `thread/started`
    /// notification. Persisting the first one keeps resume working after a
    /// restart even if the turn is interrupted before completion.
    async fn remember_thread(&self, thread_id: &str) {
        let changed = {
            let mut record = self.record.lock().await;
            if record.codex_thread_id.as_deref() == Some(thread_id) {
                false
            } else {
                record.codex_thread_id = Some(thread_id.to_string());
                record.updated_at = now_ms();
                true
            }
        };
        if changed {
            self.persist().await;
        }
    }

    /// Ask Codex to stop the running turn, then fall back to the process group.
    /// The app-server RPC is the protocol's own cancel path; the signals remain
    /// because a wedged server may never answer.
    async fn interrupt_process(&self) {
        self.interrupted.store(true, Ordering::SeqCst);
        let active = self.active_turn.lock().await.clone();
        let server = self.app_server.lock().await.clone();
        if let (Some(active), Some(server)) = (active, server) {
            let params = json!({
                "threadId": active.thread_id,
                "turnId": active.turn_id,
            });
            if let Err(error) = server
                .request_with_timeout("turn/interrupt", params, Duration::from_secs(10))
                .await
            {
                eprintln!("agent-runtime: turn/interrupt failed: {error}");
            }
            for _ in 0..50 {
                if !self.busy.load(Ordering::SeqCst) {
                    return;
                }
                sleep(Duration::from_millis(100)).await;
            }
        }
        let pid = *self.child_pid.lock().await;
        let Some(pid) = pid else {
            return;
        };
        unsafe {
            libc::killpg(pid, libc::SIGTERM);
        }
        for _ in 0..30 {
            if !self.busy.load(Ordering::SeqCst) {
                return;
            }
            sleep(Duration::from_millis(100)).await;
        }
        if self.busy.load(Ordering::SeqCst) {
            unsafe {
                libc::killpg(pid, libc::SIGKILL);
            }
        }
    }
}

struct RegistryInner {
    config: Config,
    workspace: WorkspaceManager,
    sessions: RwLock<HashMap<String, Arc<SessionRuntime>>>,
    codex_version: String,
}

#[derive(Clone)]
pub struct Registry {
    inner: Arc<RegistryInner>,
}

impl Registry {
    pub async fn load(config: Config, workspace: WorkspaceManager) -> Self {
        let codex_version = probe_codex(&config.codex_bin).await;
        let inner = Arc::new(RegistryInner {
            config,
            workspace,
            sessions: RwLock::new(HashMap::new()),
            codex_version,
        });
        let registry = Self { inner };
        registry.adopt_existing().await;
        registry
    }

    pub fn codex_version(&self) -> &str {
        &self.inner.codex_version
    }

    pub fn max_sessions(&self) -> usize {
        self.inner.config.max_sessions
    }

    pub fn session_count(&self) -> usize {
        self.inner
            .sessions
            .try_read()
            .map(|sessions| sessions.len())
            .unwrap_or_default()
    }

    async fn adopt_existing(&self) {
        let sessions_dir = self.inner.config.data_dir.join("sessions");
        let mut entries = match tokio::fs::read_dir(&sessions_dir).await {
            Ok(entries) => entries,
            Err(_) => return,
        };
        while let Ok(Some(entry)) = entries.next_entry().await {
            let dir = entry.path();
            if !dir.is_dir() {
                continue;
            }
            // Deleting a session keeps its transcript for audit but must not
            // resurrect the record after a restart.
            if tokio::fs::try_exists(dir.join("deleted"))
                .await
                .unwrap_or(false)
            {
                continue;
            }
            let raw = match tokio::fs::read(dir.join("session.json")).await {
                Ok(raw) => raw,
                Err(_) => continue,
            };
            let mut record: SessionRecord = match serde_json::from_slice(&raw) {
                Ok(record) => record,
                Err(error) => {
                    eprintln!(
                        "agent-runtime: skip unreadable session {}: {error}",
                        dir.display()
                    );
                    continue;
                }
            };
            record.last_seq = last_seq(&dir.join("events.jsonl"))
                .await
                .unwrap_or(record.last_seq);
            if record.status == "working" || record.status == "provisioning" {
                record.status = "interrupted".to_string();
            }
            let runtime = Arc::new(SessionRuntime::new(record.clone(), dir));
            self.inner
                .sessions
                .write()
                .await
                .insert(record.id.clone(), runtime);
        }
    }

    pub async fn list(&self, organization_id: &str) -> Vec<SessionRecord> {
        let sessions = self.inner.sessions.read().await;
        let mut records = Vec::new();
        for session in sessions.values() {
            let record = session.snapshot().await;
            if record.organization_id == organization_id {
                records.push(record);
            }
        }
        records.sort_by_key(|record| std::cmp::Reverse(record.created_at));
        records
    }

    pub async fn get(&self, session_id: &str) -> Option<Arc<SessionRuntime>> {
        self.inner.sessions.read().await.get(session_id).cloned()
    }

    pub async fn get_for_org(
        &self,
        session_id: &str,
        organization_id: &str,
    ) -> Option<Arc<SessionRuntime>> {
        let session = self.get(session_id).await?;
        if session.snapshot().await.organization_id == organization_id {
            Some(session)
        } else {
            None
        }
    }

    pub async fn record_for_org(
        &self,
        session_id: &str,
        organization_id: &str,
    ) -> Option<SessionRecord> {
        match self.get_for_org(session_id, organization_id).await {
            Some(session) => Some(session.snapshot().await),
            None => None,
        }
    }

    pub async fn create(&self, input: CreateSessionInput) -> Result<SessionRecord, String> {
        validate_repo_url(&input.repo_url)?;
        if input.title.trim().is_empty() {
            return Err("title is required".to_string());
        }
        if self.inner.sessions.read().await.len() >= self.inner.config.max_sessions {
            return Err(format!(
                "the node already runs {} sessions (limit {})",
                self.session_count(),
                self.inner.config.max_sessions
            ));
        }

        let id = uuid::Uuid::new_v4().to_string();
        let branch = input
            .branch
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| format!("stealth/{}", &id[..8]));
        let now = now_ms();
        let title = truncate(input.title.trim(), 120);
        let base_ref = {
            let value = input
                .base_ref
                .trim()
                .trim_start_matches("refs/heads/")
                .to_string();
            if value.is_empty() {
                "main".to_string()
            } else {
                value
            }
        };
        let record = SessionRecord {
            id: id.clone(),
            organization_id: input.organization_id.clone(),
            user_id: input.user_id.clone(),
            title,
            repo_url: input.repo_url.trim().to_string(),
            base_ref,
            branch,
            model: input.model.filter(|value| !value.trim().is_empty()),
            status: "provisioning".to_string(),
            workspace: None,
            codex_thread_id: None,
            last_error: None,
            created_at: now,
            updated_at: now,
            last_seq: 0,
        };

        let dir = self.inner.config.data_dir.join("sessions").join(&id);
        tokio::fs::create_dir_all(&dir)
            .await
            .map_err(|error| format!("create session directory: {error}"))?;
        let runtime = Arc::new(SessionRuntime::new(record.clone(), dir));
        self.inner
            .sessions
            .write()
            .await
            .insert(id.clone(), runtime.clone());
        runtime.persist().await;
        runtime
            .emit("status", json!({ "status": "provisioning" }))
            .await;
        runtime
            .emit(
                "workspace",
                json!({ "status": "preparing", "repoUrl": record.repo_url, "baseRef": record.base_ref }),
            )
            .await;

        let registry = self.clone();
        tokio::spawn(async move {
            registry.provision(runtime).await;
        });

        Ok(record)
    }

    async fn provision(&self, session: Arc<SessionRuntime>) {
        let record = session.snapshot().await;
        let result = self
            .inner
            .workspace
            .provision(
                &record.organization_id,
                &record.id,
                &record.repo_url,
                &record.base_ref,
                &record.branch,
            )
            .await;

        match result {
            Ok(workspace) => {
                {
                    let mut stored = session.record.lock().await;
                    stored.workspace = Some(workspace.clone());
                    stored.status = "idle".to_string();
                    stored.updated_at = now_ms();
                }
                session.persist().await;
                session
                    .emit(
                        "workspace",
                        json!({
                            "status": "ready",
                            "path": workspace.path,
                            "branch": workspace.branch,
                            "baseRef": workspace.base_ref,
                            "baseSha": workspace.base_sha,
                        }),
                    )
                    .await;
                session.set_status("idle").await;
            }
            Err(error) => {
                {
                    let mut stored = session.record.lock().await;
                    stored.status = "failed".to_string();
                    stored.last_error = Some(error.clone());
                    stored.updated_at = now_ms();
                }
                session.persist().await;
                session
                    .emit("workspace", json!({ "status": "failed", "error": error }))
                    .await;
                session.emit("error", json!({ "message": error })).await;
                session.set_status("failed").await;
            }
        }
    }

    pub async fn prompt(
        &self,
        session: &Arc<SessionRuntime>,
        prompt: String,
    ) -> Result<(), String> {
        let prompt = prompt.trim().to_string();
        if prompt.is_empty() {
            return Err("prompt is required".to_string());
        }
        if prompt.len() > 32_000 {
            return Err("prompt is longer than 32000 bytes".to_string());
        }
        let record = session.snapshot().await;
        if record.workspace.is_none() {
            return Err("the workspace is not ready yet".to_string());
        }
        if session
            .busy
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_err()
        {
            return Err("the agent is already working on a turn".to_string());
        }
        session.interrupted.store(false, Ordering::SeqCst);
        session
            .emit("user_message", json!({ "text": prompt }))
            .await;
        session.set_status("working").await;

        let session = session.clone();
        let config = self.inner.config.clone();
        let workspace = record.workspace.expect("workspace checked above");
        tokio::spawn(async move {
            if let Err(error) = run_turn(session.clone(), config, workspace, prompt).await {
                {
                    let mut stored = session.record.lock().await;
                    stored.last_error = Some(error.clone());
                }
                session.emit("error", json!({ "message": error })).await;
                session.set_status("failed").await;
                session.busy.store(false, Ordering::SeqCst);
            }
        });
        Ok(())
    }

    pub async fn interrupt(&self, session: &Arc<SessionRuntime>) -> bool {
        if !session.busy.load(Ordering::SeqCst) {
            return false;
        }
        // The turn loop owns the transcript: it records the interrupted turn and
        // status once Codex confirms the cancellation. This call only asks.
        session.interrupt_process().await;
        true
    }

    pub async fn delete(&self, session: &Arc<SessionRuntime>) {
        session.interrupt_process().await;
        let record = session.snapshot().await;
        if let Some(workspace) = &record.workspace {
            self.inner.workspace.remove(workspace).await;
        }
        self.inner.sessions.write().await.remove(&record.id);
        // The transcript stays on disk for audit, but the session disappears
        // from the API surface immediately.
        let deleted = now_ms().to_string();
        let _ = tokio::fs::write(session.dir.join("deleted"), deleted.as_bytes()).await;
    }

    pub async fn diff(&self, session: &Arc<SessionRuntime>) -> Result<DiffSummary, String> {
        let record = session.snapshot().await;
        let workspace = record
            .workspace
            .ok_or_else(|| "the workspace is not ready yet".to_string())?;
        self.inner.workspace.diff(&workspace).await
    }

    pub async fn subscribe(
        &self,
        session: &Arc<SessionRuntime>,
    ) -> broadcast::Receiver<AgentEvent> {
        session.events_tx.subscribe()
    }
}

async fn run_turn(
    session: Arc<SessionRuntime>,
    config: Config,
    workspace: WorkspaceInfo,
    prompt: String,
) -> Result<(), String> {
    let record = session.snapshot().await;
    let model = record.model.clone().or_else(|| config.codex_model.clone());

    let server = AppServer::spawn(&config, Path::new(&workspace.path)).await?;
    *session.child_pid.lock().await = Some(server.pid());
    *session.app_server.lock().await = Some(server.clone());

    let result = drive_turn(&session, &server, &record, &workspace, model, prompt).await;

    *session.active_turn.lock().await = None;
    *session.child_pid.lock().await = None;
    session.app_server.lock().await.take();
    session.busy.store(false, Ordering::SeqCst);
    server.shutdown().await;

    result
}

async fn drive_turn(
    session: &SessionRuntime,
    server: &AppServer,
    record: &SessionRecord,
    workspace: &WorkspaceInfo,
    model: Option<String>,
    prompt: String,
) -> Result<(), String> {
    server.initialize().await?;
    let thread_id = open_thread(server, record, workspace, model).await?;
    session.remember_thread(&thread_id).await;

    let turn = server
        .request(
            "turn/start",
            json!({
                "threadId": thread_id,
                "input": [{ "type": "text", "text": prompt }],
                "approvalPolicy": "never",
                "sandboxPolicy": { "type": "dangerFullAccess" },
            }),
        )
        .await?;
    let turn_id = turn
        .get("turn")
        .and_then(|turn| turn.get("id"))
        .and_then(Value::as_str)
        .ok_or_else(|| "codex app-server did not name the turn it started".to_string())?
        .to_string();
    *session.active_turn.lock().await = Some(ActiveTurn {
        thread_id: thread_id.clone(),
        turn_id,
    });

    let mut completion: Option<Value> = None;
    while let Some(notification) = server.next_notification().await {
        let method = notification
            .get("method")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        for (kind, data) in normalize_app_server(&notification) {
            // Codex announces the same last-turn usage more than once: repeated
            // within a turn and again when the next turn resumes the thread. The
            // transcript should show each distinct value once.
            if kind == "usage" {
                let mut previous = session.last_usage.lock().await;
                if previous.as_ref() == Some(&data) {
                    continue;
                }
                *previous = Some(data.clone());
            }
            session.emit(kind, data).await;
        }
        if method == "turn/completed" {
            completion = notification
                .get("params")
                .and_then(|params| params.get("turn"))
                .cloned();
            break;
        }
    }

    let status = completion
        .as_ref()
        .and_then(|turn| turn.get("status"))
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();

    match status.as_str() {
        "completed" => {
            session.set_status("idle").await;
            Ok(())
        }
        "interrupted" => {
            session.set_status("interrupted").await;
            Ok(())
        }
        "failed" => {
            let message = completion
                .as_ref()
                .and_then(|turn| turn.get("error"))
                .and_then(|error| error.get("message"))
                .and_then(Value::as_str)
                .unwrap_or("The agent turn failed.")
                .to_string();
            {
                let mut stored = session.record.lock().await;
                stored.last_error = Some(message);
            }
            session.persist().await;
            session.set_status("failed").await;
            Ok(())
        }
        _ if session.interrupted.load(Ordering::SeqCst) => {
            session.set_status("interrupted").await;
            Ok(())
        }
        _ => {
            let detail = truncate(server.stderr_tail().await.trim(), 2000);
            Err(if detail.is_empty() {
                "Codex ended the turn without a completion record.".to_string()
            } else {
                format!("Codex ended the turn without a completion record: {detail}")
            })
        }
    }
}

async fn open_thread(
    server: &AppServer,
    record: &SessionRecord,
    workspace: &WorkspaceInfo,
    model: Option<String>,
) -> Result<String, String> {
    let settings = json!({
        "cwd": &workspace.path,
        "approvalPolicy": "never",
        "sandbox": "danger-full-access",
    });
    if let Some(thread_id) = record
        .codex_thread_id
        .as_deref()
        .filter(|value| !value.is_empty())
    {
        let mut params = settings.clone();
        params["threadId"] = json!(thread_id);
        params["excludeTurns"] = json!(true);
        match server.request("thread/resume", params.clone()).await {
            Ok(value) => return Ok(thread_id_from(&value).unwrap_or_else(|| thread_id.to_string())),
            Err(error) if error.contains("no rollout found") => {
                eprintln!(
                    "agent-runtime: Codex has no rollout for {thread_id}; starting a new thread"
                );
            }
            Err(error) if error.contains("is archived") => {
                server
                    .request("thread/unarchive", json!({ "threadId": thread_id }))
                    .await
                    .ok();
                let value = server.request("thread/resume", params).await?;
                return Ok(thread_id_from(&value).unwrap_or_else(|| thread_id.to_string()));
            }
            Err(error) => return Err(format!("could not resume Codex thread: {error}")),
        }
    }
    let mut params = settings;
    params["threadSource"] = json!("user");
    if let Some(model) = model.filter(|value| !value.trim().is_empty()) {
        params["model"] = json!(model);
    }
    let value = server.request("thread/start", params).await?;
    thread_id_from(&value)
        .ok_or_else(|| "codex app-server did not name the thread it opened".to_string())
}

fn thread_id_from(value: &Value) -> Option<String> {
    value.get("thread")?.get("id")?.as_str().map(str::to_string)
}

async fn probe_codex(bin: &str) -> String {
    let output = Command::new(bin)
        .arg("--version")
        .stdin(Stdio::null())
        .output()
        .await;
    match output {
        Ok(output) => String::from_utf8_lossy(&output.stdout).trim().to_string(),
        Err(error) => format!("unavailable ({error})"),
    }
}

async fn append_line(path: &Path, line: &str) -> std::io::Result<()> {
    use tokio::io::AsyncWriteExt;
    let mut file = tokio::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .await?;
    file.write_all(line.as_bytes()).await?;
    file.write_all(b"\n").await?;
    file.flush().await
}

async fn last_seq(path: &Path) -> Option<i64> {
    let raw = tokio::fs::read_to_string(path).await.ok()?;
    raw.lines()
        .filter_map(|line| serde_json::from_str::<AgentEvent>(line).ok())
        .next_back()
        .map(|event| event.seq)
}

fn truncate(value: &str, limit: usize) -> String {
    if value.len() <= limit {
        return value.to_string();
    }
    let mut end = limit;
    while end > 0 && !value.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}…", &value[..end])
}
