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
use serde_json::json;
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    process::Command,
    sync::{broadcast, Mutex, RwLock},
    time::sleep,
};

use crate::{
    config::Config,
    events::{normalize_codex, now_ms, AgentEvent},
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
    busy: AtomicBool,
    interrupted: AtomicBool,
    write_lock: Mutex<()>,
    dir: PathBuf,
}

impl SessionRuntime {
    fn new(record: SessionRecord, dir: PathBuf) -> Self {
        let (events_tx, _) = broadcast::channel(2048);
        Self {
            record: Mutex::new(record),
            events_tx,
            child_pid: Mutex::new(None),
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

    async fn interrupt_process(&self) {
        self.interrupted.store(true, Ordering::SeqCst);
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
        session.interrupt_process().await;
        session.set_status("interrupted").await;
        session
            .emit("turn", json!({ "status": "interrupted" }))
            .await;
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

    let mut command = Command::new(&config.codex_bin);
    command
        .arg("exec")
        .arg("--json")
        .arg("--skip-git-repo-check")
        .arg("--dangerously-bypass-approvals-and-sandbox")
        .arg("-C")
        .arg(&workspace.path);
    if let Some(model) = &model {
        command.arg("-m").arg(model);
    }
    if let Some(thread_id) = &record.codex_thread_id {
        command.arg("resume").arg(thread_id);
    }
    command
        .arg("-")
        .env("CODEX_HOME", &config.codex_home)
        .env("NO_COLOR", "1")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);

    #[cfg(unix)]
    {
        unsafe {
            command.pre_exec(|| {
                // A new process group lets cancel stop Codex and every command
                // it started, instead of only the top-level process.
                if libc::setsid() == -1 {
                    return Err(std::io::Error::last_os_error());
                }
                Ok(())
            });
        }
    }

    let mut child = command
        .spawn()
        .map_err(|error| format!("could not start the Codex CLI: {error}"))?;
    if let Some(pid) = child.id() {
        *session.child_pid.lock().await = Some(pid as i32);
    }

    if let Some(mut stdin) = child.stdin.take() {
        let body = format!("{prompt}\n");
        if let Err(error) = stdin.write_all(body.as_bytes()).await {
            eprintln!("agent-runtime: write prompt failed: {error}");
        }
        let _ = stdin.shutdown().await;
    }

    let stderr = child.stderr.take();
    let stderr_task = tokio::spawn(async move {
        let mut buffer = String::new();
        if let Some(stderr) = stderr {
            let mut reader = BufReader::new(stderr.take(64 * 1024));
            let _ = reader.read_to_string(&mut buffer).await;
        }
        buffer
    });

    let Some(stdout) = child.stdout.take() else {
        return Err("Codex CLI produced no stdout".to_string());
    };
    let mut lines = BufReader::new(stdout).lines();
    let mut completed = false;
    while let Some(line) = lines
        .next_line()
        .await
        .map_err(|error| format!("read Codex output failed: {error}"))?
    {
        if line.trim().is_empty() {
            continue;
        }
        match serde_json::from_str::<serde_json::Value>(&line) {
            Ok(record) => {
                for (kind, data) in normalize_codex(&record) {
                    if kind == "turn"
                        && data.get("status").and_then(|value| value.as_str()) == Some("completed")
                    {
                        completed = true;
                    }
                    if kind == "session" {
                        if let Some(thread_id) = data
                            .get("codexThreadId")
                            .and_then(|value| value.as_str())
                            .filter(|value| !value.is_empty())
                        {
                            let mut stored = session.record.lock().await;
                            stored.codex_thread_id = Some(thread_id.to_string());
                            drop(stored);
                            session.persist().await;
                        }
                    }
                    session.emit(kind, data).await;
                }
            }
            Err(_) => {
                session
                    .emit("system", json!({ "raw": line, "source": "codex" }))
                    .await;
            }
        }
    }

    let status = child
        .wait()
        .await
        .map_err(|error| format!("wait for Codex failed: {error}"))?;
    *session.child_pid.lock().await = None;
    session.busy.store(false, Ordering::SeqCst);

    let stderr_text = stderr_task.await.unwrap_or_default();
    if !status.success() && !session.interrupted.load(Ordering::SeqCst) {
        let detail = truncate(stderr_text.trim(), 2000);
        let message = if detail.is_empty() {
            format!("Codex exited with status {}", status.code().unwrap_or(-1))
        } else {
            format!(
                "Codex exited with status {}: {detail}",
                status.code().unwrap_or(-1)
            )
        };
        {
            let mut stored = session.record.lock().await;
            stored.last_error = Some(message.clone());
        }
        session.persist().await;
        session.emit("error", json!({ "message": message })).await;
        session.set_status("failed").await;
        return Ok(());
    }

    if session.interrupted.load(Ordering::SeqCst) {
        return Ok(());
    }

    if completed {
        session.set_status("idle").await;
    } else {
        session
            .emit(
                "error",
                json!({ "message": "Codex ended the turn without a completion record." }),
            )
            .await;
        session.set_status("failed").await;
    }
    Ok(())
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
