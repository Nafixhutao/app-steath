use std::{
    collections::HashMap,
    path::Path,
    process::Stdio,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc,
    },
    time::Duration,
};

use serde_json::{json, Value};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::{Child, ChildStdin, Command},
    sync::{mpsc, oneshot, Mutex},
    time::timeout,
};

use crate::config::Config;

const REQUEST_TIMEOUT: Duration = Duration::from_secs(90);
const STDERR_TAIL_BYTES: usize = 4096;

struct Pending {
    method: String,
    reply: oneshot::Sender<Result<Value, String>>,
}

/// One `codex app-server` process. Codex speaks JSON-RPC over newline-delimited
/// stdio: requests carry `id` + `method`, notifications carry only `method`, and
/// server-initiated requests carry both. This is the same transport the official
/// clients and Orca use, so a turn is a normal RPC instead of a one-shot CLI
/// invocation.
pub struct AppServer {
    child: Mutex<Child>,
    stdin: Arc<Mutex<Option<ChildStdin>>>,
    pending: Arc<Mutex<HashMap<u64, Pending>>>,
    notifications: Mutex<mpsc::UnboundedReceiver<Value>>,
    next_id: AtomicU64,
    stderr_tail: Arc<Mutex<String>>,
    pid: i32,
}

impl AppServer {
    pub async fn spawn(config: &Config, cwd: &Path) -> Result<Arc<Self>, String> {
        let mut command = Command::new(&config.codex_bin);
        command
            .arg("app-server")
            .current_dir(cwd)
            .env("CODEX_HOME", &config.codex_home)
            .env("NO_COLOR", "1")
            .env("RUST_LOG", "error")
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
            .map_err(|error| format!("could not start the Codex app-server: {error}"))?;
        let pid = child.id().map(|pid| pid as i32).unwrap_or_default();
        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| "Codex app-server has no stdin".to_string())?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| "Codex app-server has no stdout".to_string())?;
        let stderr = child.stderr.take();

        let stdin = Arc::new(Mutex::new(Some(stdin)));
        let pending: Arc<Mutex<HashMap<u64, Pending>>> = Arc::new(Mutex::new(HashMap::new()));
        let stderr_tail = Arc::new(Mutex::new(String::new()));
        let (notifications_tx, notifications) = mpsc::unbounded_channel();

        spawn_reader(stdout, stdin.clone(), pending.clone(), notifications_tx);
        if let Some(stderr) = stderr {
            spawn_stderr_reader(stderr, stderr_tail.clone());
        }

        Ok(Arc::new(Self {
            child: Mutex::new(child),
            stdin,
            pending,
            notifications: Mutex::new(notifications),
            next_id: AtomicU64::new(1),
            stderr_tail,
            pid,
        }))
    }

    pub fn pid(&self) -> i32 {
        self.pid
    }

    pub async fn initialize(&self) -> Result<(), String> {
        self.request(
            "initialize",
            json!({
                "clientInfo": {
                    "name": "stealth_agent_runtime",
                    "title": "Stealth",
                    "version": env!("CARGO_PKG_VERSION"),
                },
            }),
        )
        .await?;
        self.notify("initialized", Value::Null).await
    }

    pub async fn request(&self, method: &str, params: Value) -> Result<Value, String> {
        self.request_with_timeout(method, params, REQUEST_TIMEOUT)
            .await
    }

    pub async fn request_with_timeout(
        &self,
        method: &str,
        params: Value,
        limit: Duration,
    ) -> Result<Value, String> {
        let id = self.next_id.fetch_add(1, Ordering::SeqCst);
        let (reply, response) = oneshot::channel();
        self.pending.lock().await.insert(
            id,
            Pending {
                method: method.to_string(),
                reply,
            },
        );
        if let Err(error) = self
            .write(json!({ "id": id, "method": method, "params": params }))
            .await
        {
            self.pending.lock().await.remove(&id);
            return Err(error);
        }
        match timeout(limit, response).await {
            Ok(Ok(result)) => result,
            Ok(Err(_)) => Err(format!("codex app-server dropped the {method} request")),
            Err(_) => {
                self.pending.lock().await.remove(&id);
                Err(format!(
                    "codex app-server did not answer {method} within {}s",
                    limit.as_secs()
                ))
            }
        }
    }

    pub async fn notify(&self, method: &str, params: Value) -> Result<(), String> {
        let payload = if params.is_null() {
            json!({ "method": method })
        } else {
            json!({ "method": method, "params": params })
        };
        self.write(payload).await
    }

    pub async fn next_notification(&self) -> Option<Value> {
        self.notifications.lock().await.recv().await
    }

    pub async fn stderr_tail(&self) -> String {
        self.stderr_tail.lock().await.clone()
    }

    /// Close stdin and give the server a bounded grace period, then stop its
    /// whole process group. Called after every turn so an idle session does not
    /// keep a provider process around.
    pub async fn shutdown(&self) {
        if let Some(mut stdin) = self.stdin.lock().await.take() {
            let _ = stdin.shutdown().await;
        }
        let mut child = self.child.lock().await;
        if timeout(Duration::from_secs(2), child.wait()).await.is_ok() {
            return;
        }
        unsafe {
            libc::killpg(self.pid, libc::SIGTERM);
        }
        if timeout(Duration::from_secs(2), child.wait()).await.is_err() {
            unsafe {
                libc::killpg(self.pid, libc::SIGKILL);
            }
            let _ = child.wait().await;
        }
    }

    async fn write(&self, payload: Value) -> Result<(), String> {
        let mut line = serde_json::to_vec(&payload)
            .map_err(|error| format!("serialize app-server request: {error}"))?;
        line.push(b'\n');
        let mut stdin = self.stdin.lock().await;
        let Some(stdin) = stdin.as_mut() else {
            return Err("codex app-server stdin is closed".to_string());
        };
        stdin
            .write_all(&line)
            .await
            .map_err(|error| format!("write to codex app-server failed: {error}"))
    }
}

fn spawn_reader(
    stdout: tokio::process::ChildStdout,
    stdin: Arc<Mutex<Option<ChildStdin>>>,
    pending: Arc<Mutex<HashMap<u64, Pending>>>,
    notifications: mpsc::UnboundedSender<Value>,
) {
    tokio::spawn(async move {
        let mut lines = BufReader::new(stdout).lines();
        loop {
            let line = match lines.next_line().await {
                Ok(Some(line)) => line,
                _ => break,
            };
            if line.trim().is_empty() {
                continue;
            }
            let message: Value = match serde_json::from_str(&line) {
                Ok(message) => message,
                Err(_) => continue,
            };
            let method = message.get("method").and_then(Value::as_str);
            let id = message.get("id").and_then(rpc_id);
            match (id, method) {
                (Some(id), Some(method)) => {
                    // Server-initiated request. The runtime turns approvals off,
                    // so anything that still asks is declined instead of blocking.
                    let result = if method == "item/tool/requestUserInput" {
                        json!({ "answers": {} })
                    } else {
                        json!({ "decision": "decline" })
                    };
                    let line = format!("{}\n", json!({ "id": id, "result": result }));
                    if let Some(stdin) = stdin.lock().await.as_mut() {
                        let _ = stdin.write_all(line.as_bytes()).await;
                    }
                }
                (Some(id), None) => {
                    let Some(waiter) = pending.lock().await.remove(&id) else {
                        continue;
                    };
                    let reply = match message.get("error") {
                        Some(error) if !error.is_null() => {
                            Err(format!("{} failed: {}", waiter.method, rpc_error(error)))
                        }
                        _ => Ok(message.get("result").cloned().unwrap_or(Value::Null)),
                    };
                    let _ = waiter.reply.send(reply);
                }
                (None, Some(_)) => {
                    if notifications.send(message).is_err() {
                        break;
                    }
                }
                (None, None) => {}
            }
        }
        // The child is gone, so every unanswered RPC is gone with it.
        for (_, waiter) in pending.lock().await.drain() {
            let _ = waiter.reply.send(Err(format!(
                "codex app-server exited during {}",
                waiter.method
            )));
        }
    });
}

fn spawn_stderr_reader(stderr: tokio::process::ChildStderr, tail: Arc<Mutex<String>>) {
    tokio::spawn(async move {
        let mut lines = BufReader::new(stderr).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            let mut current = tail.lock().await;
            current.push_str(trimmed);
            current.push('\n');
            if current.len() > STDERR_TAIL_BYTES {
                let mut cut = current.len() - STDERR_TAIL_BYTES;
                while cut < current.len() && !current.is_char_boundary(cut) {
                    cut += 1;
                }
                let drain = current.drain(..cut);
                drop(drain);
            }
        }
    });
}

fn rpc_id(value: &Value) -> Option<u64> {
    value
        .as_u64()
        .or_else(|| value.as_str().and_then(|value| value.parse().ok()))
}

fn rpc_error(error: &Value) -> String {
    let message = error
        .get("message")
        .and_then(Value::as_str)
        .unwrap_or("unknown error");
    match error.get("code").and_then(Value::as_i64) {
        Some(code) => format!("{message} (code {code})"),
        None => message.to_string(),
    }
}
