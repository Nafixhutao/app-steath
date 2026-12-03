//! Runs the external commands the Node Agent needs: git, docker, tar, Trivy and
//! ClamAV. Commands are never passed through a shell, so repository values and
//! user-supplied names cannot inject extra commands.

use std::path::{Path, PathBuf};
use std::process::Stdio;

use async_trait::async_trait;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;

/// One external command.
#[derive(Debug, Clone, Default)]
pub struct Options {
    pub dir: Option<PathBuf>,
    /// `KEY=VALUE` entries appended to the inherited environment.
    pub env: Vec<String>,
    pub name: String,
    pub args: Vec<String>,
    /// Fed to the command's standard input. It is how a secret reaches
    /// `docker exec` without appearing in the process arguments.
    pub stdin: Option<String>,
}

impl Options {
    pub fn new(name: impl Into<String>) -> Self {
        Self {
            name: name.into(),
            ..Self::default()
        }
    }

    pub fn args<I, S>(mut self, args: I) -> Self
    where
        I: IntoIterator<Item = S>,
        S: Into<String>,
    {
        self.args = args.into_iter().map(Into::into).collect();
        self
    }

    pub fn dir(mut self, dir: impl Into<PathBuf>) -> Self {
        self.dir = Some(dir.into());
        self
    }

    pub fn env(mut self, key: &str, value: &str) -> Self {
        self.env.push(format!("{key}={value}"));
        self
    }

    pub fn stdin(mut self, value: impl Into<String>) -> Self {
        self.stdin = Some(value.into());
        self
    }

    fn command(&self) -> Command {
        let mut command = Command::new(&self.name);
        command.args(&self.args);
        // Dropping the future must stop the command, so a cancelled Build does
        // not leave `docker build` running in the background.
        command.kill_on_drop(true);
        if let Some(dir) = &self.dir {
            command.current_dir(dir);
        }
        for entry in &self.env {
            if let Some((key, value)) = entry.split_once('=') {
                command.env(key, value);
            }
        }
        if self.stdin.is_some() {
            command.stdin(Stdio::piped());
        }
        command
    }
}

#[derive(Debug, thiserror::Error)]
#[error("{message}")]
pub struct Error {
    message: String,
    /// Standard output captured before the command failed. `clamscan` prints
    /// the files it found and then exits non-zero, so the caller still needs the
    /// findings; every other caller ignores it.
    stdout: String,
}

impl Error {
    pub fn new(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            stdout: String::new(),
        }
    }

    fn with_stdout(message: impl Into<String>, stdout: String) -> Self {
        Self {
            message: message.into(),
            stdout,
        }
    }

    pub fn stdout(&self) -> &str {
        &self.stdout
    }
}

/// The command runner. Tests substitute a fake; the real implementation shells
/// out to the host.
#[async_trait]
pub trait Executor: Send + Sync {
    /// Runs the command and reports each stdout and stderr line as it arrives.
    async fn stream(
        &self,
        options: Options,
        on_line: &mut (dyn FnMut(String) + Send),
    ) -> Result<(), Error>;
    /// Runs the command and returns its standard output.
    async fn output(&self, options: Options) -> Result<String, Error>;
    /// Runs the command and writes stdout to `path`, for binary Backups.
    async fn output_to_file(&self, options: Options, path: &Path) -> Result<(), Error>;
    /// Runs the command with stdin read from `path`, for Restores.
    async fn run_file(&self, options: Options, path: &Path) -> Result<(), Error>;
}

#[derive(Debug, Clone, Copy, Default)]
pub struct SystemExecutor;

#[async_trait]
impl Executor for SystemExecutor {
    async fn stream(
        &self,
        options: Options,
        on_line: &mut (dyn FnMut(String) + Send),
    ) -> Result<(), Error> {
        let mut command = options.command();
        command.stdout(Stdio::piped()).stderr(Stdio::piped());
        let mut child = command
            .spawn()
            .map_err(|error| Error::new(format!("start {}: {error}", options.name)))?;

        if let Some(stdin) = options.stdin.as_deref() {
            if let Some(mut pipe) = child.stdin.take() {
                pipe.write_all(stdin.as_bytes()).await.map_err(|error| {
                    Error::new(format!("write {} stdin: {error}", options.name))
                })?;
            }
        }

        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| Error::new("open stdout: no pipe"))?;
        let stderr = child
            .stderr
            .take()
            .ok_or_else(|| Error::new("open stderr: no pipe"))?;
        let mut stdout = BufReader::new(stdout).lines();
        let mut stderr = BufReader::new(stderr).lines();
        let mut stdout_open = true;
        let mut stderr_open = true;

        while stdout_open || stderr_open {
            tokio::select! {
                line = stdout.next_line(), if stdout_open => {
                    match line {
                        Ok(Some(line)) => on_line(line),
                        Ok(None) => stdout_open = false,
                        Err(error) => {
                            return Err(Error::new(format!("read {} output: {error}", options.name)));
                        }
                    }
                }
                line = stderr.next_line(), if stderr_open => {
                    match line {
                        Ok(Some(line)) => on_line(line),
                        Ok(None) => stderr_open = false,
                        Err(error) => {
                            return Err(Error::new(format!("read {} output: {error}", options.name)));
                        }
                    }
                }
            }
        }

        let status = child
            .wait()
            .await
            .map_err(|error| Error::new(format!("{}: {error}", options.name)))?;
        if !status.success() {
            return Err(Error::new(format!("{}: {status}", options.name)));
        }

        Ok(())
    }

    async fn output(&self, options: Options) -> Result<String, Error> {
        let mut command = options.command();
        command.stdout(Stdio::piped()).stderr(Stdio::piped());
        let mut child = command
            .spawn()
            .map_err(|error| Error::new(format!("start {}: {error}", options.name)))?;

        if let Some(stdin) = options.stdin.as_deref() {
            if let Some(mut pipe) = child.stdin.take() {
                pipe.write_all(stdin.as_bytes()).await.map_err(|error| {
                    Error::new(format!("write {} stdin: {error}", options.name))
                })?;
            }
        }

        let output = child
            .wait_with_output()
            .await
            .map_err(|error| Error::new(format!("{}: {error}", options.name)))?;
        let stdout = String::from_utf8_lossy(&output.stdout).into_owned();
        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            let combined = format!("{stderr}{stdout}");
            return Err(Error::with_stdout(
                format!("{}: {}: {}", options.name, output.status, combined.trim()),
                stdout,
            ));
        }

        Ok(stdout)
    }

    async fn output_to_file(&self, options: Options, path: &Path) -> Result<(), Error> {
        if let Some(parent) = path.parent() {
            tokio::fs::create_dir_all(parent)
                .await
                .map_err(|error| Error::new(format!("create {}: {error}", parent.display())))?;
        }

        // Point the child straight at the file instead of draining its stdout
        // ourselves. Some producers, `pg_dump` among them, write more than a
        // pipe holds; reading stderr to EOF first would deadlock as soon as the
        // stdout pipe filled.
        let file = tokio::fs::File::create(path)
            .await
            .map_err(|error| Error::new(format!("create {}: {error}", path.display())))?
            .into_std()
            .await;

        let mut command = options.command();
        command.stdout(Stdio::from(file)).stderr(Stdio::piped());
        let mut child = command
            .spawn()
            .map_err(|error| Error::new(format!("start {}: {error}", options.name)))?;

        if let Some(stdin) = options.stdin.as_deref() {
            if let Some(mut pipe) = child.stdin.take() {
                pipe.write_all(stdin.as_bytes()).await.map_err(|error| {
                    Error::new(format!("write {} stdin: {error}", options.name))
                })?;
            }
        }

        let mut stderr = Vec::new();
        if let Some(mut pipe) = child.stderr.take() {
            pipe.read_to_end(&mut stderr)
                .await
                .map_err(|error| Error::new(format!("read {} stderr: {error}", options.name)))?;
        }

        let status = child
            .wait()
            .await
            .map_err(|error| Error::new(format!("{}: {error}", options.name)))?;
        if !status.success() {
            let _ = tokio::fs::remove_file(path).await;
            let stderr = String::from_utf8_lossy(&stderr);
            return Err(Error::new(format!(
                "{}: {}: {}",
                options.name,
                status,
                stderr.trim()
            )));
        }

        Ok(())
    }

    async fn run_file(&self, options: Options, path: &Path) -> Result<(), Error> {
        let file = tokio::fs::File::open(path)
            .await
            .map_err(|error| Error::new(format!("open {}: {error}", path.display())))?;

        let mut command = options.command();
        command.stdin(Stdio::from(file.into_std().await));
        command.stdout(Stdio::piped()).stderr(Stdio::piped());
        let output = command
            .output()
            .await
            .map_err(|error| Error::new(format!("{}: {error}", options.name)))?;
        if !output.status.success() {
            let stdout = String::from_utf8_lossy(&output.stdout);
            let stderr = String::from_utf8_lossy(&output.stderr);
            return Err(Error::new(format!(
                "{}: {}: {}",
                options.name,
                output.status,
                format!("{stderr}{stdout}").trim()
            )));
        }

        Ok(())
    }
}
