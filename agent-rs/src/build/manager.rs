//! Runs the Build half of a Deployment: clone a public repository at a branch,
//! build the Dockerfile with BuildKit, and keep the streamed log in memory so
//! the Control Plane can read it while the Build runs and after it finishes.

use std::collections::HashMap;
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use percent_encoding::percent_decode_str;
use tokio_util::sync::CancellationToken;
use url::Url;

use crate::exec::{Executor, Options};
use crate::util::{is_file, now_rfc3339};

use super::zeroconfig;

pub const DEFAULT_DOCKERFILE_PATH: &str = "Dockerfile";

const CANCEL_WAIT: Duration = Duration::from_secs(10);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Status {
    Running,
    Succeeded,
    Failed,
    Cancelled,
}

impl Status {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Running => "running",
            Self::Succeeded => "succeeded",
            Self::Failed => "failed",
            Self::Cancelled => "cancelled",
        }
    }
}

#[derive(Debug, Clone, Default)]
pub struct Request {
    pub build_id: String,
    pub repo_url: String,
    pub branch: String,
    pub dockerfile_path: String,
    pub image_tag: String,
    /// Only used when the repository has no Dockerfile and the agent generates
    /// one.
    pub container_port: i32,
    /// Pins the Build to an exact commit. Empty means the branch tip.
    pub commit_sha: String,
}

#[derive(Debug, Clone, Default)]
pub struct Snapshot {
    pub build_id: String,
    pub status: String,
    pub image_ref: String,
    pub commit_sha: String,
    pub error: String,
    pub started_at: String,
    pub finished_at: Option<String>,
}

#[derive(Debug, Clone)]
pub struct LogEvent {
    pub sequence: i64,
    pub message: String,
    pub timestamp: String,
}

#[derive(Debug, thiserror::Error)]
pub enum BuildError {
    #[error("unknown build")]
    UnknownBuild,
    #[error("{0}")]
    Invalid(String),
}

struct State {
    request: Request,
    status: Status,
    image_ref: String,
    commit_sha: String,
    error: String,
    started_at: String,
    finished_at: Option<String>,
    logs: Vec<LogEvent>,
    cancel: CancellationToken,
}

impl State {
    fn snapshot(&self) -> Snapshot {
        Snapshot {
            build_id: self.request.build_id.clone(),
            status: self.status.as_str().to_owned(),
            image_ref: self.image_ref.clone(),
            commit_sha: self.commit_sha.clone(),
            error: self.error.clone(),
            started_at: self.started_at.clone(),
            finished_at: self.finished_at.clone(),
        }
    }
}

struct Inner {
    builds: Mutex<HashMap<String, State>>,
    work_root: PathBuf,
    executor: Arc<dyn Executor>,
    clock: Arc<dyn Fn() -> String + Send + Sync>,
    max_builds: usize,
}

/// Owns every Build on this node. Builds run in the background so the HTTP
/// handler can answer immediately and the Control Plane can stream logs.
#[derive(Clone)]
pub struct Manager {
    inner: Arc<Inner>,
}

impl Manager {
    pub fn new(work_root: impl Into<PathBuf>, executor: Arc<dyn Executor>) -> Self {
        Self::with_clock(work_root, executor, Arc::new(now_rfc3339))
    }

    pub fn with_clock(
        work_root: impl Into<PathBuf>,
        executor: Arc<dyn Executor>,
        clock: Arc<dyn Fn() -> String + Send + Sync>,
    ) -> Self {
        Self {
            inner: Arc::new(Inner {
                builds: Mutex::new(HashMap::new()),
                work_root: work_root.into(),
                executor,
                clock,
                max_builds: 50,
            }),
        }
    }

    /// Validates the Request, records the Build, and runs it in the background.
    /// A known Build id returns the existing Build unchanged.
    pub fn start(&self, request: Request) -> Result<Snapshot, BuildError> {
        validate(&request)?;

        let mut builds = self.lock();
        if let Some(existing) = builds.get(&request.build_id) {
            return Ok(existing.snapshot());
        }
        prune(&mut builds, self.inner.max_builds);

        let state = State {
            request: request.clone(),
            status: Status::Running,
            image_ref: String::new(),
            commit_sha: String::new(),
            error: String::new(),
            started_at: (self.inner.clock)(),
            finished_at: None,
            logs: Vec::new(),
            cancel: CancellationToken::new(),
        };
        builds.insert(request.build_id.clone(), state);

        let snapshot = builds
            .get(&request.build_id)
            .map(State::snapshot)
            .unwrap_or_default();
        drop(builds);

        self.append(
            &request.build_id,
            format!("Starting build for {}", request.repo_url),
        );

        let manager = self.clone();
        let build_id = request.build_id.clone();
        tokio::spawn(async move {
            manager.execute(build_id).await;
        });

        Ok(snapshot)
    }

    pub fn get(&self, build_id: &str) -> Result<Snapshot, BuildError> {
        let builds = self.lock();
        builds
            .get(build_id)
            .map(State::snapshot)
            .ok_or(BuildError::UnknownBuild)
    }

    /// Cancels a running Build and waits for it to settle, so the caller sees
    /// the final status. A finished Build keeps its status.
    pub async fn cancel(&self, build_id: &str) -> Result<Snapshot, BuildError> {
        {
            let builds = self.lock();
            let state = builds.get(build_id).ok_or(BuildError::UnknownBuild)?;
            if state.status == Status::Running {
                state.cancel.cancel();
            }
        }

        let deadline = tokio::time::Instant::now() + CANCEL_WAIT;
        loop {
            {
                let builds = self.lock();
                match builds.get(build_id) {
                    Some(state) if state.status != Status::Running => {
                        return Ok(state.snapshot());
                    }
                    Some(_) => {}
                    None => return Err(BuildError::UnknownBuild),
                }
            }
            if tokio::time::Instant::now() >= deadline {
                break;
            }
            tokio::time::sleep(Duration::from_millis(25)).await;
        }

        let builds = self.lock();
        builds
            .get(build_id)
            .map(State::snapshot)
            .ok_or(BuildError::UnknownBuild)
    }

    /// Events with a sequence greater than `after`, plus whether the Build has
    /// finished.
    pub fn events_since(
        &self,
        build_id: &str,
        after: i64,
    ) -> Result<(Vec<LogEvent>, bool), BuildError> {
        let builds = self.lock();
        let state = builds.get(build_id).ok_or(BuildError::UnknownBuild)?;
        let events = state
            .logs
            .iter()
            .filter(|event| event.sequence > after)
            .cloned()
            .collect();
        Ok((events, state.status != Status::Running))
    }

    async fn execute(&self, build_id: String) {
        let (request, token) = {
            let builds = self.lock();
            match builds.get(&build_id) {
                Some(state) => (state.request.clone(), state.cancel.clone()),
                None => return,
            }
        };

        let workspace = self.inner.work_root.join(&request.build_id);
        let (status, image_ref, error) = self.run(&token, &build_id, &request, &workspace).await;
        let _ = tokio::fs::remove_dir_all(&workspace).await;
        self.complete(&build_id, status, image_ref, error);
    }

    async fn run(
        &self,
        token: &CancellationToken,
        build_id: &str,
        request: &Request,
        workspace: &Path,
    ) -> (Status, String, String) {
        if let Err(error) = tokio::fs::create_dir_all(workspace).await {
            return (
                Status::Failed,
                String::new(),
                format!("Could not prepare the Build workspace: {error}"),
            );
        }

        let checkout = workspace.join("src");
        let (repo_url, branch, subdirectory) =
            normalize_repo_request(&request.repo_url, &request.branch);
        if let Err(reason) = validate_git_target(&repo_url, &branch).await {
            return (Status::Failed, String::new(), reason);
        }
        if repo_url != request.repo_url || branch != request.branch {
            self.append(
                build_id,
                format!("Normalized repository URL to {repo_url} at branch {branch}"),
            );
        }
        if !subdirectory.is_empty() {
            self.append(
                build_id,
                format!("Using repository subfolder {subdirectory} as the project root"),
            );
        }

        self.append(build_id, format!("Cloning {repo_url} at branch {branch}"));
        let clone = hardened_git(
            workspace,
            [
                "clone".to_owned(),
                "--depth".to_owned(),
                "1".to_owned(),
                "--single-branch".to_owned(),
                "--branch".to_owned(),
                branch.clone(),
                "--".to_owned(),
                repo_url.clone(),
                checkout.to_string_lossy().into_owned(),
            ],
        );
        if let Err(failure) = self.stream_step(token, build_id, clone).await {
            return match failure {
                StepFailure::Cancelled => (Status::Cancelled, String::new(), String::new()),
                StepFailure::Failed(message) => (
                    Status::Failed,
                    String::new(),
                    format!("Could not clone the repository: {message}"),
                ),
            };
        }

        let commit_sha = match self
            .output_step(
                token,
                Options::new("git")
                    .dir(&checkout)
                    .args(["rev-parse", "HEAD"]),
            )
            .await
        {
            Ok(output) => output.trim().to_owned(),
            Err(StepFailure::Cancelled) => {
                return (Status::Cancelled, String::new(), String::new());
            }
            Err(StepFailure::Failed(message)) => {
                return (
                    Status::Failed,
                    String::new(),
                    format!("Could not read the checked out commit: {message}"),
                );
            }
        };

        let mut commit_sha = commit_sha;
        let want = request.commit_sha.trim();
        if !want.is_empty() && !commit_sha.starts_with(want) {
            if want.starts_with('-') {
                return (
                    Status::Failed,
                    String::new(),
                    "Invalid commit reference.".to_owned(),
                );
            }
            self.append(build_id, format!("Fetching commit {want}"));
            let fetched = self
                .stream_step(
                    token,
                    build_id,
                    hardened_git(
                        &checkout,
                        [
                            "fetch".to_owned(),
                            "--depth".to_owned(),
                            "1".to_owned(),
                            "origin".to_owned(),
                            "--".to_owned(),
                            want.to_owned(),
                        ],
                    ),
                )
                .await;
            if let Err(failure) = fetched {
                if failure.cancelled() {
                    return (Status::Cancelled, String::new(), String::new());
                }
                self.append(
                    build_id,
                    format!(
                        "Could not fetch the commit by id, fetching {} instead",
                        request.branch
                    ),
                );
                if let Err(failure) = self
                    .stream_step(
                        token,
                        build_id,
                        hardened_git(
                            &checkout,
                            [
                                "fetch".to_owned(),
                                "--depth".to_owned(),
                                "1".to_owned(),
                                "origin".to_owned(),
                                "--".to_owned(),
                                request.branch.clone(),
                            ],
                        ),
                    )
                    .await
                {
                    if failure.cancelled() {
                        return (Status::Cancelled, String::new(), String::new());
                    }
                    return (
                        Status::Failed,
                        String::new(),
                        format!("Could not fetch commit {want}: {}", failure.message()),
                    );
                }
            }

            if let Err(failure) = self
                .stream_step(
                    token,
                    build_id,
                    Options::new("git").dir(&checkout).args(["checkout", want]),
                )
                .await
            {
                if failure.cancelled() {
                    return (Status::Cancelled, String::new(), String::new());
                }
                return (
                    Status::Failed,
                    String::new(),
                    format!("Could not check out commit {want}: {}", failure.message()),
                );
            }

            let resolved = match self
                .output_step(
                    token,
                    Options::new("git")
                        .dir(&checkout)
                        .args(["rev-parse", "HEAD"]),
                )
                .await
            {
                Ok(output) => output,
                Err(StepFailure::Cancelled) => {
                    return (Status::Cancelled, String::new(), String::new());
                }
                Err(StepFailure::Failed(message)) => {
                    return (
                        Status::Failed,
                        String::new(),
                        format!("Could not read the checked out commit: {message}"),
                    );
                }
            };
            commit_sha = resolved.trim().to_owned();
        }

        self.set_commit(build_id, &commit_sha);
        self.append(build_id, format!("Checked out commit {commit_sha}"));

        let (dockerfile_path, context_dir) =
            match self.resolve_build_source(build_id, request, workspace, &checkout, &subdirectory)
            {
                Ok(source) => source,
                Err(message) => return (Status::Failed, String::new(), message),
            };

        self.append(
            build_id,
            format!("Building image {} with BuildKit", request.image_tag),
        );

        let mut build_args = vec![
            "build".to_owned(),
            "--progress=plain".to_owned(),
            "--file".to_owned(),
            dockerfile_path.to_string_lossy().into_owned(),
            "--tag".to_owned(),
            request.image_tag.clone(),
            "--build-arg".to_owned(),
            "BUILDKIT_INLINE_CACHE=1".to_owned(),
        ];
        if let Some(cache_from) = self.previous_image(token, &request.image_tag).await {
            self.append(build_id, format!("Reusing layers from {cache_from}"));
            build_args.push("--cache-from".to_owned());
            build_args.push(cache_from);
        }
        build_args.push(".".to_owned());

        let build = Options::new("docker")
            .dir(&context_dir)
            .env("DOCKER_BUILDKIT", "1")
            .args(build_args);
        if let Err(failure) = self.stream_step(token, build_id, build).await {
            if failure.cancelled() {
                return (Status::Cancelled, String::new(), String::new());
            }
            return (
                Status::Failed,
                String::new(),
                format!("Build failed: {}", failure.message()),
            );
        }

        self.append(build_id, format!("Built image {}", request.image_tag));

        (Status::Succeeded, request.image_tag.clone(), String::new())
    }

    async fn previous_image(&self, token: &CancellationToken, image_tag: &str) -> Option<String> {
        // Mirrors the Go check: only a colon after the last slash names a tag.
        let repository = match image_tag.rfind(':') {
            Some(colon) if image_tag.rfind('/').is_none_or(|slash| colon > slash) => {
                &image_tag[..colon]
            }
            _ => image_tag,
        };

        let output = self
            .output_step(
                token,
                Options::new("docker").args(vec![
                    "images".to_owned(),
                    "--format".to_owned(),
                    "{{.Repository}}:{{.Tag}}".to_owned(),
                    "--filter".to_owned(),
                    format!("reference={repository}"),
                ]),
            )
            .await
            .ok()?;

        for line in output.lines() {
            let reference = line.trim();
            if !reference.contains('/') || reference.contains("<none>") || reference == image_tag {
                continue;
            }
            return Some(reference.to_owned());
        }

        None
    }

    fn resolve_build_source(
        &self,
        build_id: &str,
        request: &Request,
        workspace: &Path,
        checkout: &Path,
        subdirectory: &str,
    ) -> Result<(PathBuf, PathBuf), String> {
        let project_root = if subdirectory.is_empty() {
            checkout.to_path_buf()
        } else {
            let candidate = checkout.join(subdirectory);
            if subdirectory
                .split('/')
                .any(|part| part == ".." || part == "." || part.is_empty())
                || candidate
                    .components()
                    .any(|component| matches!(component, Component::ParentDir | Component::RootDir))
            {
                return Err("The repository subfolder is outside the repository.".to_owned());
            }
            if !candidate.is_dir() {
                return Err(format!(
                    "The repository subfolder {subdirectory} does not exist."
                ));
            }
            candidate
        };

        let name = &request.dockerfile_path;
        let at_project = project_root.join(name);
        if project_root != checkout && is_file(&at_project) {
            return Ok((at_project, project_root));
        }
        let at_checkout = checkout.join(name);
        if is_file(&at_checkout) {
            return Ok((at_checkout, checkout.to_path_buf()));
        }

        if name != DEFAULT_DOCKERFILE_PATH {
            return Err(format!(
                "Dockerfile not found at {name}. Fix the Dockerfile path or add the file to the repository."
            ));
        }

        let generated = zeroconfig::detect(&project_root, request.container_port)?
            .ok_or_else(|| {
                format!(
                    "No Dockerfile found at {name} and Stealth could not detect a framework it can build. \
                     Add a Dockerfile to the repository, or point the repository URL at a subfolder with /tree/<branch>/<folder>."
                )
            })?;

        let generated_path = workspace.join("Dockerfile.stealth");
        std::fs::write(&generated_path, &generated.contents)
            .map_err(|error| format!("Could not write the generated Dockerfile: {error}"))?;

        self.append(
            build_id,
            format!(
                "No Dockerfile found; detected a {} and generated one at {}",
                generated.framework, name
            ),
        );
        Ok((generated_path, generated.context_dir))
    }

    async fn stream_step(
        &self,
        token: &CancellationToken,
        build_id: &str,
        options: Options,
    ) -> Result<(), StepFailure> {
        let mut on_line = |line: String| self.append(build_id, line);
        tokio::select! {
            _ = token.cancelled() => Err(StepFailure::Cancelled),
            result = self.inner.executor.stream(options, &mut on_line) => {
                result.map_err(|error| StepFailure::Failed(error.to_string()))
            }
        }
    }

    async fn output_step(
        &self,
        token: &CancellationToken,
        options: Options,
    ) -> Result<String, StepFailure> {
        tokio::select! {
            _ = token.cancelled() => Err(StepFailure::Cancelled),
            result = self.inner.executor.output(options) => {
                result.map_err(|error| StepFailure::Failed(error.to_string()))
            }
        }
    }

    fn append(&self, build_id: &str, message: impl Into<String>) {
        let mut builds = self.lock();
        if let Some(state) = builds.get_mut(build_id) {
            if state.status == Status::Running {
                let sequence = state.logs.len() as i64 + 1;
                let timestamp = (self.inner.clock)();
                state.logs.push(LogEvent {
                    sequence,
                    message: message.into(),
                    timestamp,
                });
            }
        }
    }

    fn set_commit(&self, build_id: &str, commit_sha: &str) {
        let mut builds = self.lock();
        if let Some(state) = builds.get_mut(build_id) {
            state.commit_sha = commit_sha.to_owned();
        }
    }

    fn complete(&self, build_id: &str, status: Status, image_ref: String, error: String) {
        let mut builds = self.lock();
        let Some(state) = builds.get_mut(build_id) else {
            return;
        };
        if state.status != Status::Running {
            return;
        }

        state.status = status;
        state.image_ref = image_ref;
        state.error = error.clone();
        state.finished_at = Some((self.inner.clock)());

        match status {
            Status::Failed if !error.is_empty() => push_log(state, &self.inner.clock, error),
            Status::Cancelled => push_log(state, &self.inner.clock, "Build cancelled".to_owned()),
            _ => {}
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<String, State>> {
        self.inner
            .builds
            .lock()
            .unwrap_or_else(|error| error.into_inner())
    }
}

fn push_log(state: &mut State, clock: &Arc<dyn Fn() -> String + Send + Sync>, message: String) {
    let sequence = state.logs.len() as i64 + 1;
    state.logs.push(LogEvent {
        sequence,
        message,
        timestamp: clock(),
    });
}

enum StepFailure {
    Cancelled,
    Failed(String),
}

impl StepFailure {
    fn cancelled(&self) -> bool {
        matches!(self, Self::Cancelled)
    }

    fn message(&self) -> &str {
        match self {
            Self::Cancelled => "cancelled",
            Self::Failed(message) => message,
        }
    }
}

fn validate(request: &Request) -> Result<(), BuildError> {
    let invalid = |message: &str| {
        Err(BuildError::Invalid(format!(
            "invalid build request: {message}"
        )))
    };

    if request.build_id.trim().is_empty() {
        return invalid("buildId is required");
    }
    if request.repo_url.trim().is_empty() {
        return invalid("repoUrl is required");
    }
    if request.branch.trim().is_empty() {
        return invalid("branch is required");
    }
    if request.image_tag.trim().is_empty() {
        return invalid("imageTag is required");
    }
    if request.dockerfile_path.trim().is_empty() {
        return invalid("dockerfilePath is required");
    }

    Ok(())
}

fn prune(builds: &mut HashMap<String, State>, max_builds: usize) {
    if builds.len() < max_builds {
        return;
    }

    let finished: Vec<String> = builds
        .iter()
        .filter(|(_, state)| state.status != Status::Running)
        .map(|(id, _)| id.clone())
        .collect();
    for id in finished {
        builds.remove(&id);
        if builds.len() < max_builds {
            return;
        }
    }
}

/// Turns a pasted repository page URL into the bare clone URL git needs,
/// extracting the branch and the subfolder when the URL carries them.
pub fn normalize_repo_request(raw_url: &str, branch: &str) -> (String, String, String) {
    let mut trimmed = raw_url.trim();
    trimmed = trimmed.trim_end_matches('/');
    trimmed = trimmed.strip_suffix(".git").unwrap_or(trimmed);

    let Ok(parsed) = Url::parse(trimmed) else {
        return (raw_url.to_owned(), branch.to_owned(), String::new());
    };
    let Some(host) = parsed.host_str() else {
        return (raw_url.to_owned(), branch.to_owned(), String::new());
    };

    let segments: Vec<String> = parsed
        .path()
        .trim_matches('/')
        .split('/')
        .filter(|segment| !segment.is_empty())
        .map(str::to_owned)
        .collect();

    let host = host.to_lowercase();
    if !matches!(host.as_str(), "github.com" | "www.github.com")
        || segments.len() < 4
        || !matches!(segments[2].as_str(), "blob" | "tree")
    {
        return (raw_url.to_owned(), branch.to_owned(), String::new());
    }

    let mut clone = parsed.clone();
    clone.set_path(&format!("/{}/{}.git", segments[0], segments[1]));
    clone.set_query(None);
    clone.set_fragment(None);
    if !matches!(clone.scheme(), "https" | "http") {
        let _ = clone.set_scheme("https");
    }

    let tail: Vec<String> = segments[3..].to_vec();
    let configured_segs: Vec<&str> = branch
        .split('/')
        .filter(|segment| !segment.is_empty())
        .collect();

    let (resolved_branch, mut path_segments) = if !configured_segs.is_empty()
        && tail.len() >= configured_segs.len()
        && tail[..configured_segs.len()]
            .iter()
            .zip(&configured_segs)
            .all(|(left, right)| left == right)
    {
        (branch.to_owned(), tail[configured_segs.len()..].to_vec())
    } else {
        (tail[0].clone(), tail[1..].to_vec())
    };

    if segments[2] == "blob" && !path_segments.is_empty() {
        path_segments.pop();
    }
    let encoded = path_segments.join("/");
    let subdirectory = percent_decode_str(&encoded)
        .decode_utf8_lossy()
        .into_owned();

    (
        clone.to_string().trim_end_matches('/').to_owned(),
        resolved_branch,
        subdirectory,
    )
}

fn hardened_git<I>(dir: &Path, subcommand_args: I) -> Options
where
    I: IntoIterator<Item = String>,
{
    let mut args = vec![
        "-c".to_owned(),
        "credential.helper=".to_owned(),
        "-c".to_owned(),
        "http.followRedirects=false".to_owned(),
        "-c".to_owned(),
        "protocol.allow=never".to_owned(),
        "-c".to_owned(),
        "protocol.https.allow=always".to_owned(),
        "-c".to_owned(),
        "core.symlinks=false".to_owned(),
    ];
    args.extend(subcommand_args);
    Options::new("git")
        .dir(dir)
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_ASKPASS", "/bin/false")
}

fn is_public_ip(ip: std::net::IpAddr) -> bool {
    match ip {
        std::net::IpAddr::V4(v4) => {
            let octets = v4.octets();
            let is_cgnat = octets[0] == 100 && (octets[1] & 0xc0) == 64;
            !v4.is_loopback()
                && !v4.is_private()
                && !v4.is_link_local()
                && !v4.is_unspecified()
                && !v4.is_broadcast()
                && !v4.is_multicast()
                && !v4.is_documentation()
                && !is_cgnat
        }
        std::net::IpAddr::V6(v6) => {
            if let Some(mapped) = v6.to_ipv4_mapped() {
                return is_public_ip(std::net::IpAddr::V4(mapped));
            }
            !v6.is_loopback()
                && !v6.is_unspecified()
                && !v6.is_multicast()
                && !v6.is_unique_local()
                && !v6.is_unicast_link_local()
        }
    }
}

async fn validate_git_target(repo_url: &str, branch: &str) -> Result<(), String> {
    if branch.is_empty() || branch.starts_with('-') {
        return Err("Invalid repository branch.".to_owned());
    }
    let parsed = Url::parse(repo_url).map_err(|_| "Invalid repository URL.".to_owned())?;
    if parsed.scheme() != "https" || !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("Repository URL must use HTTPS without embedded credentials.".to_owned());
    }
    match parsed.host() {
        Some(url::Host::Ipv4(ip)) => {
            if !is_public_ip(std::net::IpAddr::V4(ip)) {
                return Err("Repository host must be a public IP address.".to_owned());
            }
        }
        Some(url::Host::Ipv6(ip)) => {
            if !is_public_ip(std::net::IpAddr::V6(ip)) {
                return Err("Repository host must be a public IP address.".to_owned());
            }
        }
        Some(url::Host::Domain(domain)) => {
            let normalized = domain.trim().trim_end_matches('.').to_ascii_lowercase();
            let blocked_suffix = [
                "nip.io",
                "sslip.io",
                "xip.io",
                "localtest.me",
                "lvh.me",
                "traefik.me",
            ]
            .iter()
            .any(|suffix| normalized == *suffix || normalized.ends_with(&format!(".{suffix}")));
            if normalized == "localhost"
                || normalized.ends_with(".localhost")
                || normalized.ends_with(".local")
                || normalized.ends_with(".internal")
                || blocked_suffix
                || !normalized.contains('.')
            {
                return Err("Repository host must be a public domain.".to_owned());
            }
            let port = parsed.port_or_known_default().unwrap_or(443);
            if let Ok(addresses) = tokio::net::lookup_host((domain, port)).await {
                for address in addresses {
                    if !is_public_ip(address.ip()) {
                        return Err(
                            "Repository host resolves to a non-public IP address.".to_owned()
                        );
                    }
                }
            }
        }
        None => return Err("Repository URL is missing a host.".to_owned()),
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use async_trait::async_trait;

    struct Noop;

    impl Noop {
        fn new() -> Self {
            Self
        }
    }

    #[async_trait]
    impl Executor for Noop {
        async fn stream(
            &self,
            _options: Options,
            on_line: &mut (dyn FnMut(String) + Send),
        ) -> Result<(), crate::exec::Error> {
            on_line("fake command line".to_owned());
            Ok(())
        }

        async fn output(&self, _options: Options) -> Result<String, crate::exec::Error> {
            Ok("0123456789abcdef".to_owned())
        }

        async fn output_to_file(
            &self,
            _options: Options,
            _path: &Path,
        ) -> Result<(), crate::exec::Error> {
            Ok(())
        }

        async fn run_file(
            &self,
            _options: Options,
            _path: &Path,
        ) -> Result<(), crate::exec::Error> {
            Ok(())
        }
    }

    fn request(id: &str) -> Request {
        Request {
            build_id: id.to_owned(),
            repo_url: "https://github.com/example/app".to_owned(),
            branch: "main".to_owned(),
            dockerfile_path: "Dockerfile".to_owned(),
            image_tag: "stealth/service-1:latest".to_owned(),
            container_port: 3000,
            commit_sha: String::new(),
        }
    }

    #[test]
    fn rejects_an_incomplete_request() {
        let manager = Manager::new(std::env::temp_dir(), Arc::new(Noop::new()));
        let error = manager.start(Request::default()).expect_err("must fail");
        assert_eq!(
            error.to_string(),
            "invalid build request: buildId is required"
        );
    }

    #[tokio::test]
    async fn start_is_idempotent_per_build_id() {
        let manager = Manager::new(std::env::temp_dir(), Arc::new(Noop::new()));
        let first = manager.start(request("build-1")).expect("start");
        let second = manager.start(request("build-1")).expect("start again");
        assert_eq!(first.build_id, second.build_id);
        assert_eq!(second.status, "running");
    }

    #[test]
    fn unknown_builds_are_not_found() {
        let manager = Manager::new(std::env::temp_dir(), Arc::new(Noop::new()));
        assert!(matches!(
            manager.get("missing"),
            Err(BuildError::UnknownBuild)
        ));
    }

    #[test]
    fn normalizes_a_github_tree_url() {
        let (repo, branch, subdirectory) =
            normalize_repo_request("https://github.com/example/app/tree/main/web", "old");
        assert_eq!(repo, "https://github.com/example/app.git");
        assert_eq!(branch, "main");
        assert_eq!(subdirectory, "web");

        let (slash_repo, slash_branch, slash_subdir) = normalize_repo_request(
            "https://github.com/example/app/tree/feature/fix/web",
            "feature/fix",
        );
        assert_eq!(slash_repo, "https://github.com/example/app.git");
        assert_eq!(slash_branch, "feature/fix");
        assert_eq!(slash_subdir, "web");
    }

    #[test]
    fn normalizes_a_github_blob_url_to_its_parent_folder() {
        let (repo, branch, subdirectory) = normalize_repo_request(
            "https://github.com/example/app/blob/main/src/index.ts",
            "old",
        );
        assert_eq!(repo, "https://github.com/example/app.git");
        assert_eq!(branch, "main");
        assert_eq!(subdirectory, "src");
    }

    #[test]
    fn keeps_a_plain_clone_url_unchanged() {
        let (repo, branch, subdirectory) =
            normalize_repo_request("https://git.example.com/team/app.git", "main");
        assert_eq!(repo, "https://git.example.com/team/app.git");
        assert_eq!(branch, "main");
        assert!(subdirectory.is_empty());
    }

    #[tokio::test]
    async fn rejects_ssrf_targets_and_leading_dash_branches() {
        assert!(
            validate_git_target("http://github.com/acme/app", "main")
                .await
                .is_err()
        );
        assert!(
            validate_git_target("https://127.0.0.1/acme/app", "main")
                .await
                .is_err()
        );
        assert!(
            validate_git_target("https://169.254.169.254/latest", "main")
                .await
                .is_err()
        );
        assert!(
            validate_git_target("https://127.0.0.1.nip.io/acme/app", "main")
                .await
                .is_err()
        );
        assert!(
            validate_git_target("https://github.com/acme/app", "--upload-pack=sh")
                .await
                .is_err()
        );
        assert!(
            validate_git_target("https://github.com/acme/app", "main")
                .await
                .is_ok()
        );
    }

    #[test]
    fn hardened_git_disables_redirects_and_prompts() {
        let options = hardened_git(Path::new("/tmp"), ["clone".to_owned()]);
        assert!(
            options
                .args
                .windows(2)
                .any(|w| w == ["-c", "http.followRedirects=false"])
        );
        assert!(
            options
                .args
                .windows(2)
                .any(|w| w == ["-c", "protocol.https.allow=always"])
        );
        assert!(
            options
                .args
                .windows(2)
                .any(|w| w == ["-c", "protocol.allow=never"])
        );
        assert!(options.env.contains(&"GIT_TERMINAL_PROMPT=0".to_owned()));
        assert!(options.env.contains(&"GIT_ASKPASS=/bin/false".to_owned()));
    }
}
