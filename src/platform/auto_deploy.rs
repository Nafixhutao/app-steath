use laravel::db;
use laravel::task;
use std::process::Stdio;

use crate::platform::{deployments, nodes};

/// How many Services one pass may look at. Bounds the work per interval.
const PASS_LIMIT: i64 = 200;

/// Parallel `git ls-remote` calls. Small: the pass shares a host with builds.
const PASS_CONCURRENCY: usize = 4;

/// `git ls-remote` against a slow host must not stall the pass forever.
const GIT_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(15);

#[derive(Clone, Debug, Default)]
pub struct Counts {
    pub checked: usize,
    pub triggered: usize,
    pub unchanged: usize,
    pub skipped: usize,
    pub failed: usize,
}

#[derive(laravel::db::FromRow)]
struct Candidate {
    service_id: String,
    organization_id: String,
    repo_url: String,
    branch: String,
}

/// One polling pass for public repositories. A webhook needs write access to the
/// user's repository, which a public Service does not have, so the scheduler
/// asks the branch head instead: `git ls-remote` against the HTTPS clone URL, no
/// credentials and no rate limit. A push becomes a Deployment on the next pass.
///
/// Each Service is handled independently: a repository that is gone, private, or
/// unreachable only fails its own Service.
pub async fn poll() -> laravel::Result<Counts> {
    let mut counts = Counts::default();

    let candidates = db::query!(
        r#"SELECT s."id" AS service_id, p."organizationId" AS organization_id,
                  s."repoUrl" AS repo_url, s."branch" AS branch
           FROM "service" s
           JOIN "project" p ON p."id" = s."projectId"
           WHERE s."autoDeploy"
             AND s."status" <> 'suspended'
             AND (s."previewExpiresAt" IS NULL OR s."previewExpiresAt" > now())
             AND NOT EXISTS (
               SELECT 1 FROM "deployment" d
               WHERE d."serviceId" = s."id"
                 AND d."status" IN ('queued', 'building', 'deploying')
             )
           ORDER BY s."createdAt", s."id"
           LIMIT {PASS_LIMIT}"#
    )
    .select_as::<Candidate>()
    .await?;

    if candidates.is_empty() {
        return Ok(counts);
    }

    // Without a node the claim would be taken and released every minute. One
    // check up front keeps the pass quiet while the Agent is away.
    if nodes::healthy().await?.is_none() {
        return Ok(counts);
    }

    let results = task::map(candidates, PASS_CONCURRENCY, check_one).await?;

    for one in results {
        counts.checked += one.checked;
        counts.triggered += one.triggered;
        counts.unchanged += one.unchanged;
        counts.skipped += one.skipped;
        counts.failed += one.failed;
    }

    Ok(counts)
}

/// One Service: read the branch head, claim the commit, then start the
/// Deployment. A branch that is missing or a repository that cannot be read
/// only affects this Service.
async fn check_one(candidate: Candidate) -> laravel::Result<Counts> {
    let mut counts = Counts {
        checked: 1,
        ..Counts::default()
    };

    let (repo_url, branches) = resolve_repo_candidates(&candidate.repo_url, &candidate.branch);
    let display_branch = branches.first().map(String::as_str).unwrap_or(&candidate.branch);

    let sha = match head_sha(&repo_url, &branches).await {
        Ok(Some(sha)) => sha,
        // A branch that does not exist is a configuration the user can still
        // fix; logging it every minute would flood the scheduler output.
        Ok(None) => {
            counts.skipped += 1;
            return Ok(counts);
        }
        Err(error) => {
            counts.failed += 1;
            tracing::warn!(
                service = %candidate.service_id,
                branch = %display_branch,
                %error,
                "auto deploy: could not read the branch head"
            );
            return Ok(counts);
        }
    };

    // Claiming before triggering keeps a burst of pushes from building one
    // commit twice; a claim that is not followed by a trigger is released.
    if !claim(&candidate.service_id, &sha).await? {
        counts.unchanged += 1;
        return Ok(counts);
    }

    match deployments::trigger_auto(&candidate.organization_id, &candidate.service_id, &sha).await {
        Ok(_) => {
            counts.triggered += 1;
            tracing::info!(
                service = %candidate.service_id,
                commit = %&sha[..7],
                "auto deploy started"
            );
        }
        Err(error) => {
            counts.failed += 1;
            tracing::warn!(
                service = %candidate.service_id,
                %error,
                "auto deploy: could not start a Deployment"
            );
            release(&candidate.service_id, &sha).await?;
        }
    }

    Ok(counts)
}

/// Reads the head SHA of the matching branch. When a GitHub browser URL embeds
/// a slash-containing ref alongside a subpath, checks candidate refs from
/// longest to shortest and picks the longest matching head ref.
async fn head_sha(repo_url: &str, candidate_branches: &[String]) -> laravel::Result<Option<String>> {
    crate::platform::services::ensure_public_repo_url(repo_url).await?;
    let mut references = Vec::with_capacity(candidate_branches.len());
    for candidate in candidate_branches {
        let valid = crate::platform::services::validate_branch(Some(candidate))?;
        references.push(format!("refs/heads/{valid}"));
    }

    let mut command = tokio::process::Command::new("git");
    command
        .args([
            "-c",
            "credential.helper=",
            "-c",
            "http.followRedirects=false",
            "-c",
            "protocol.allow=never",
            "-c",
            "protocol.https.allow=always",
            "ls-remote",
            "--heads",
            "--",
            repo_url,
        ])
        .args(&references)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_ASKPASS", "/bin/false")
        .stdin(Stdio::null())
        .kill_on_drop(true);

    let output = match tokio::time::timeout(GIT_TIMEOUT, command.output()).await {
        Ok(Ok(output)) => output,
        Ok(Err(error)) => {
            return Err(laravel::Error::msg(format!("git ls-remote gagal: {error}")));
        }
        Err(_) => return Err(laravel::Error::msg("git ls-remote melewati batas waktu")),
    };

    if !output.status.success() {
        let message = String::from_utf8_lossy(&output.stderr);
        return Err(laravel::Error::msg(format!("git ls-remote gagal: {}", message.trim())));
    }

    Ok(pick_longest_head(&String::from_utf8_lossy(&output.stdout), &references))
}

fn pick_longest_head(stdout: &str, preferred_refs: &[String]) -> Option<String> {
    if preferred_refs.len() <= 1 {
        return parse_head(stdout);
    }

    let parsed: Vec<(String, String)> = stdout
        .lines()
        .filter_map(|line| {
            let mut parts = line.split_whitespace();
            let sha = parts.next()?;
            let ref_name = parts.next()?;
            (sha.len() == 40 && sha.bytes().all(|byte| byte.is_ascii_hexdigit()))
                .then(|| (sha.to_ascii_lowercase(), ref_name.to_owned()))
        })
        .collect();

    for preferred in preferred_refs {
        if let Some((sha, _)) = parsed.iter().find(|(_, ref_name)| ref_name == preferred) {
            return Some(sha.clone());
        }
    }

    parse_head(stdout)
}

/// `git ls-remote --heads` prints `<sha>\t<ref>` per matching ref. Anything that
/// is not a full SHA is ignored so a warning line cannot become a commit id.
fn parse_head(stdout: &str) -> Option<String> {
    stdout.lines().find_map(|line| {
        let sha = line.split_whitespace().next()?;
        (sha.len() == 40 && sha.bytes().all(|byte| byte.is_ascii_hexdigit())).then(|| sha.to_ascii_lowercase())
    })
}

/// Takes the commit as done before the Deployment exists, so two passes cannot
/// both trigger it. Returns false when this commit was already claimed.
async fn claim(service_id: &str, sha: &str) -> laravel::Result<bool> {
    let updated = db::query!(
        r#"UPDATE "service" SET "lastAutoDeploySha" = {sha}
           WHERE "id" = {service_id} AND "lastAutoDeploySha" IS DISTINCT FROM {sha}"#
    )
    .update()
    .await?;

    Ok(updated == 1)
}

/// Normalizes a GitHub `/tree/<branch>/<subdir>` or `/blob/...` browser URL into
/// the bare HTTPS clone URL and candidate branches (preserving configured
/// slash-containing branches and ranking longest URL prefixes first).
fn resolve_repo_candidates(raw_url: &str, branch: &str) -> (String, Vec<String>) {
    let trimmed = raw_url.trim().trim_end_matches('/');
    let trimmed = trimmed.strip_suffix(".git").unwrap_or(trimmed);

    let Ok(parsed) = url::Url::parse(trimmed) else {
        return (raw_url.to_owned(), vec![branch.to_owned()]);
    };
    let Some(host) = parsed.host_str() else {
        return (raw_url.to_owned(), vec![branch.to_owned()]);
    };

    let segments: Vec<&str> = parsed
        .path()
        .trim_matches('/')
        .split('/')
        .filter(|segment| !segment.is_empty())
        .collect();

    let host = host.to_ascii_lowercase();
    if !matches!(host.as_str(), "github.com" | "www.github.com")
        || segments.len() < 4
        || !matches!(segments[2], "blob" | "tree")
    {
        return (raw_url.to_owned(), vec![branch.to_owned()]);
    }

    let mut clone = parsed.clone();
    clone.set_path(&format!("/{}/{}.git", segments[0], segments[1]));
    clone.set_query(None);
    clone.set_fragment(None);
    if !matches!(clone.scheme(), "https" | "http") {
        let _ = clone.set_scheme("https");
    }

    let tail = &segments[3..];
    let branch_segs: Vec<&str> = branch.split('/').filter(|segment| !segment.is_empty()).collect();
    if !branch_segs.is_empty() && tail.len() >= branch_segs.len() && tail[..branch_segs.len()] == branch_segs[..] {
        return (
            clone.to_string().trim_end_matches('/').to_owned(),
            vec![branch.to_owned()],
        );
    }

    let max_end = if segments[2] == "blob" && tail.len() > 1 {
        tail.len() - 1
    } else {
        tail.len()
    };

    let mut candidates = Vec::with_capacity(max_end);
    for end in (1..=max_end).rev() {
        candidates.push(tail[..end].join("/"));
    }

    (clone.to_string().trim_end_matches('/').to_owned(), candidates)
}

#[cfg_attr(not(test), allow(dead_code))]
fn normalize_repo_request(raw_url: &str, branch: &str) -> (String, String) {
    let (repo, candidates) = resolve_repo_candidates(raw_url, branch);
    let chosen = candidates.into_iter().next().unwrap_or_else(|| branch.to_owned());
    (repo, chosen)
}

/// Forgets a claim when the Deployment never started, so the next pass retries.
async fn release(service_id: &str, sha: &str) -> laravel::Result<()> {
    db::query!(
        r#"UPDATE "service" SET "lastAutoDeploySha" = NULL
           WHERE "id" = {service_id} AND "lastAutoDeploySha" = {sha}"#
    )
    .update()
    .await?;

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{normalize_repo_request, parse_head, pick_longest_head, resolve_repo_candidates};

    #[test]
    fn normalizes_github_subfolder_urls_for_ls_remote() {
        let (repo, candidates) = resolve_repo_candidates("https://github.com/example/app/tree/main/apps/web", "old");
        assert_eq!(repo, "https://github.com/example/app.git");
        assert!(candidates.contains(&"main".to_owned()));

        let (plain_repo, plain_branch) = normalize_repo_request("https://github.com/example/app.git", "release");
        assert_eq!(plain_repo, "https://github.com/example/app.git");
        assert_eq!(plain_branch, "release");
    }

    #[test]
    fn preserves_slash_containing_branch_names() {
        let (repo, branch) =
            normalize_repo_request("https://github.com/example/app/tree/feature/fix/src", "feature/fix");
        assert_eq!(repo, "https://github.com/example/app.git");
        assert_eq!(branch, "feature/fix");

        let (_, candidates) = resolve_repo_candidates("https://github.com/example/app/tree/feature/fix/src", "main");
        assert_eq!(candidates, vec!["feature/fix/src", "feature/fix", "feature"]);

        let stdout = "1111111111111111111111111111111111111111\trefs/heads/feature\n\
                      2222222222222222222222222222222222222222\trefs/heads/feature/fix\n";
        let preferred: Vec<String> = candidates.into_iter().map(|c| format!("refs/heads/{c}")).collect();
        assert_eq!(
            pick_longest_head(stdout, &preferred).as_deref(),
            Some("2222222222222222222222222222222222222222")
        );
    }

    #[test]
    fn reads_the_first_full_sha() {
        let output = "0123456789abcdef0123456789abcdef01234567\trefs/heads/main\n";
        assert_eq!(
            parse_head(output).as_deref(),
            Some("0123456789abcdef0123456789abcdef01234567")
        );
    }

    #[test]
    fn ignores_a_missing_branch_and_short_values() {
        assert_eq!(parse_head(""), None);
        assert_eq!(parse_head("not-a-sha\trefs/heads/main\n"), None);
    }
}
