use std::{
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tokio::{process::Command, time::timeout};

const DIFF_LIMIT_BYTES: usize = 512 * 1024;

/// A checkout created for one session. The bare mirror is shared; the worktree
/// is the unit of work, exactly like Orca's model.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceInfo {
    pub path: String,
    pub mirror: String,
    pub branch: String,
    pub base_sha: String,
    pub base_ref: String,
    pub repo_url: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffSummary {
    pub patch: String,
    pub files: Vec<String>,
    pub stat: String,
    pub branch: String,
    pub base_sha: String,
    pub truncated: bool,
}

#[derive(Clone)]
pub struct WorkspaceManager {
    pub workspaces_dir: PathBuf,
    pub repos_dir: PathBuf,
    pub timeout: Duration,
}

impl WorkspaceManager {
    pub async fn provision(
        &self,
        organization_id: &str,
        session_id: &str,
        repo_url: &str,
        base_ref: &str,
        branch: &str,
    ) -> Result<WorkspaceInfo, String> {
        validate_repo_url(repo_url)?;
        validate_component(organization_id)?;
        validate_component(session_id)?;
        validate_branch(branch)?;

        let mirror = self.repos_dir.join(mirror_key(repo_url));
        if mirror.join("HEAD").exists() {
            self.git(
                &["fetch", "--prune", "--tags", "origin"],
                Some(&mirror),
                Duration::from_secs(180),
            )
            .await
            .map_err(|error| format!("git fetch failed: {error}"))?;
        } else {
            if mirror.exists() {
                let _ = tokio::fs::remove_dir_all(&mirror).await;
            }
            tokio::fs::create_dir_all(&self.repos_dir)
                .await
                .map_err(|error| format!("create repos dir: {error}"))?;
            self.git(
                &[
                    "clone",
                    "--bare",
                    "--quiet",
                    repo_url,
                    mirror
                        .to_str()
                        .ok_or_else(|| "repository cache path is not UTF-8".to_string())?,
                ],
                None,
                Duration::from_secs(300),
            )
            .await
            .map_err(|error| format!("git clone failed: {error}"))?;
        }

        let base_oid = self.resolve_base(&mirror, base_ref).await?;
        let path = self.workspaces_dir.join(organization_id).join(session_id);
        if path.exists() {
            let _ = tokio::fs::remove_dir_all(&path).await;
        }
        if let Some(parent) = path.parent() {
            tokio::fs::create_dir_all(parent)
                .await
                .map_err(|error| format!("create workspace parent: {error}"))?;
        }

        self.git(
            &[
                "worktree",
                "add",
                "--quiet",
                "-B",
                branch,
                path.to_str()
                    .ok_or_else(|| "workspace path is not UTF-8".to_string())?,
                &base_oid,
            ],
            Some(&mirror),
            Duration::from_secs(120),
        )
        .await
        .map_err(|error| format!("git worktree add failed: {error}"))?;

        let base_sha = self
            .git(&["rev-parse", "HEAD"], Some(&path), Duration::from_secs(30))
            .await
            .map_err(|error| format!("git rev-parse failed: {error}"))?
            .trim()
            .to_string();

        Ok(WorkspaceInfo {
            path: path.to_string_lossy().to_string(),
            mirror: mirror.to_string_lossy().to_string(),
            branch: branch.to_string(),
            base_sha,
            base_ref: base_ref.to_string(),
            repo_url: repo_url.to_string(),
        })
    }

    pub async fn diff(&self, workspace: &WorkspaceInfo) -> Result<DiffSummary, String> {
        let path = PathBuf::from(&workspace.path);
        if !path.exists() {
            return Err("workspace is missing".to_string());
        }

        // `-N` makes untracked files visible in `git diff` without staging their
        // contents. A failure here (for example a read-only checkout) is not
        // fatal; tracked changes still produce a useful patch.
        let _ = self
            .git(&["add", "-N", "."], Some(&path), Duration::from_secs(30))
            .await;

        let mut patch = self
            .git(
                &[
                    "diff",
                    "--no-color",
                    "--no-ext-diff",
                    &workspace.base_sha,
                    "--",
                ],
                Some(&path),
                Duration::from_secs(60),
            )
            .await
            .map_err(|error| format!("git diff failed: {error}"))?;

        let truncated = patch.len() > DIFF_LIMIT_BYTES;
        if truncated {
            patch.truncate(DIFF_LIMIT_BYTES);
            patch.push_str("\n\n[diff truncated by the agent runtime]\n");
        }

        let stat = self
            .git(
                &["diff", "--stat", "--no-color", &workspace.base_sha, "--"],
                Some(&path),
                Duration::from_secs(30),
            )
            .await
            .unwrap_or_default();

        let status = self
            .git(
                &["status", "--porcelain"],
                Some(&path),
                Duration::from_secs(30),
            )
            .await
            .unwrap_or_default();
        let files = status
            .lines()
            .filter_map(|line| {
                let path = line.get(3..)?.trim();
                if path.is_empty() {
                    None
                } else {
                    Some(path.to_string())
                }
            })
            .collect();

        let branch = self
            .git(
                &["rev-parse", "--abbrev-ref", "HEAD"],
                Some(&path),
                Duration::from_secs(30),
            )
            .await
            .unwrap_or_else(|_| workspace.branch.clone())
            .trim()
            .to_string();

        Ok(DiffSummary {
            patch,
            files,
            stat,
            branch,
            base_sha: workspace.base_sha.clone(),
            truncated,
        })
    }

    pub async fn remove(&self, workspace: &WorkspaceInfo) {
        let mirror = PathBuf::from(&workspace.mirror);
        let path = PathBuf::from(&workspace.path);
        if mirror.exists() {
            let _ = self
                .git(
                    &[
                        "worktree",
                        "remove",
                        "--force",
                        path.to_str().unwrap_or_default(),
                    ],
                    Some(&mirror),
                    Duration::from_secs(60),
                )
                .await;
        }
        if path.exists() {
            let _ = tokio::fs::remove_dir_all(&path).await;
        }
        // The branch is intentionally kept. Deleting a branch that holds
        // unmerged work is the one destructive action this manager never takes
        // implicitly.
    }

    async fn resolve_base(&self, mirror: &Path, base_ref: &str) -> Result<String, String> {
        let candidates = [
            format!("refs/heads/{base_ref}"),
            base_ref.to_string(),
            "HEAD".to_string(),
        ];
        for candidate in candidates {
            if let Ok(output) = self
                .git(
                    &["rev-parse", "--verify", "--quiet", &candidate],
                    Some(mirror),
                    Duration::from_secs(30),
                )
                .await
            {
                let value = output.trim().to_string();
                if !value.is_empty() {
                    return Ok(value);
                }
            }
        }
        Err(format!("base ref `{base_ref}` was not found"))
    }

    async fn git(
        &self,
        args: &[&str],
        cwd: Option<&Path>,
        limit: Duration,
    ) -> Result<String, String> {
        let mut command = Command::new("git");
        command
            .args(args)
            .env("GIT_TERMINAL_PROMPT", "0")
            .env("GIT_ASKPASS", "/bin/true")
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        if let Some(cwd) = cwd {
            command.current_dir(cwd);
        }

        let child = command.spawn().map_err(|error| error.to_string())?;
        let output = timeout(limit.max(self.timeout), child.wait_with_output())
            .await
            .map_err(|_| "git timed out".to_string())?
            .map_err(|error| error.to_string())?;

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            let stdout = String::from_utf8_lossy(&output.stdout);
            let detail = if stderr.trim().is_empty() {
                stdout
            } else {
                stderr
            };
            return Err(truncate(detail.trim(), 2000));
        }
        Ok(String::from_utf8_lossy(&output.stdout).to_string())
    }
}

fn validate_component(value: &str) -> Result<(), String> {
    if value.is_empty()
        || value.len() > 128
        || !value
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_'))
    {
        return Err("identifier contains unsupported characters".to_string());
    }
    Ok(())
}

fn validate_branch(value: &str) -> Result<(), String> {
    if value.is_empty()
        || value.len() > 120
        || value.starts_with('-')
        || value.contains("..")
        || value.contains('\\')
        || value.ends_with('/')
    {
        return Err("branch name is not valid".to_string());
    }
    Ok(())
}

/// Only remote HTTPS repositories are accepted. A `file://` or `ssh://` URL
/// would let a member read the node's disk or use a host credential.
pub fn validate_repo_url(value: &str) -> Result<(), String> {
    let trimmed = value.trim();
    if trimmed.len() > 500 {
        return Err("repository URL is too long".to_string());
    }
    if !(trimmed.starts_with("https://") || trimmed.starts_with("http://127.0.0.1")) {
        return Err("repository URL must start with https://".to_string());
    }
    if trimmed.contains(char::is_whitespace) {
        return Err("repository URL must not contain whitespace".to_string());
    }
    Ok(())
}

pub fn mirror_key(url: &str) -> String {
    let digest = Sha256::digest(url.trim().as_bytes());
    hex::encode(&digest[..12])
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

#[cfg(test)]
mod tests {
    use super::{mirror_key, validate_repo_url};

    #[test]
    fn only_remote_https_repositories_are_allowed() {
        assert!(validate_repo_url("https://github.com/octocat/Hello-World.git").is_ok());
        assert!(validate_repo_url("http://127.0.0.1/repo.git").is_ok());
        assert!(validate_repo_url("file:///etc/passwd").is_err());
        assert!(validate_repo_url("ssh://git@github.com/x/y.git").is_err());
        assert!(validate_repo_url("https://github.com/x/y repo").is_err());
    }

    #[test]
    fn mirror_keys_are_stable_and_distinct() {
        assert_eq!(
            mirror_key("https://github.com/a/b.git"),
            mirror_key(" https://github.com/a/b.git ")
        );
        assert_ne!(
            mirror_key("https://github.com/a/b.git"),
            mirror_key("https://github.com/a/c.git")
        );
    }
}
