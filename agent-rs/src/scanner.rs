//! Inspects a built image with Trivy and ClamAV. Scanning is advisory: a
//! scanner that cannot run becomes an informational finding instead of failing
//! the Deployment, so the Platform Admin sees both the risk and the fact that a
//! scan was not possible.

use std::path::Path;
use std::sync::Arc;

use serde::Deserialize;
use serde_json::{Map, Value};

use crate::exec::{Executor, Options};

pub const SCANNER_TRIVY: &str = "trivy";
pub const SCANNER_CLAMAV: &str = "clamav";

#[derive(Debug, Clone)]
pub struct Finding {
    pub scanner: String,
    pub severity: String,
    pub title: String,
    pub details: Map<String, Value>,
}

pub struct Scanner {
    work_root: std::path::PathBuf,
    executor: Arc<dyn Executor>,
    trivy_bin: String,
    clam_bin: String,
    extract_bin: String,
}

impl Scanner {
    pub fn new(work_root: impl Into<std::path::PathBuf>, executor: Arc<dyn Executor>) -> Self {
        Self {
            work_root: work_root.into(),
            executor,
            trivy_bin: "trivy".to_owned(),
            clam_bin: "clamscan".to_owned(),
            extract_bin: "tar".to_owned(),
        }
    }

    pub fn set_trivy_bin(&mut self, path: Option<&str>) {
        if let Some(path) = path.filter(|path| !path.trim().is_empty()) {
            self.trivy_bin = path.to_owned();
        }
    }

    pub fn set_clamav_bin(&mut self, path: Option<&str>) {
        if let Some(path) = path.filter(|path| !path.trim().is_empty()) {
            self.clam_bin = path.to_owned();
        }
    }

    pub async fn scan(&self, image_ref: &str) -> Vec<Finding> {
        let mut findings = self.scan_trivy(image_ref).await;
        findings.extend(self.scan_clamav(image_ref).await);
        findings
    }

    async fn scan_trivy(&self, image_ref: &str) -> Vec<Finding> {
        let output = self
            .executor
            .output(Options::new(&self.trivy_bin).args([
                "image",
                "--quiet",
                "--format",
                "json",
                "--scanners",
                "vuln,secret,misconfig",
                image_ref,
            ]))
            .await;

        let output = match output {
            Ok(output) => output,
            Err(error) => return vec![failure_finding(SCANNER_TRIVY, &error.to_string())],
        };

        let report: TrivyReport = match serde_json::from_str(&output) {
            Ok(report) => report,
            Err(error) => {
                return vec![failure_finding(
                    SCANNER_TRIVY,
                    &format!("Trivy output is not valid JSON: {error}"),
                )];
            }
        };

        let mut findings = Vec::new();
        for result in report.results {
            for vulnerability in result.vulnerabilities {
                findings.push(Finding {
                    scanner: SCANNER_TRIVY.to_owned(),
                    severity: normalize_severity(&vulnerability.severity),
                    title: first_non_empty(&[
                        &vulnerability.title,
                        &vulnerability.vulnerability_id,
                        "Vulnerability",
                    ]),
                    details: details([
                        ("kind", "vulnerability"),
                        ("target", &result.target),
                        ("vulnerabilityId", &vulnerability.vulnerability_id),
                        ("package", &vulnerability.pkg_name),
                        ("installedVersion", &vulnerability.installed_version),
                        ("fixedVersion", &vulnerability.fixed_version),
                        ("description", &vulnerability.description),
                    ]),
                });
            }

            for secret in result.secrets {
                findings.push(Finding {
                    scanner: SCANNER_TRIVY.to_owned(),
                    severity: normalize_severity(&secret.severity),
                    title: first_non_empty(&[&secret.title, &secret.rule_id, "Secret"]),
                    details: details([
                        ("kind", "secret"),
                        ("target", &result.target),
                        ("ruleId", &secret.rule_id),
                        ("category", &secret.category),
                    ]),
                });
            }

            for misconfiguration in result.misconfigurations {
                findings.push(Finding {
                    scanner: SCANNER_TRIVY.to_owned(),
                    severity: normalize_severity(&misconfiguration.severity),
                    title: first_non_empty(&[
                        &misconfiguration.title,
                        &misconfiguration.id,
                        "Misconfiguration",
                    ]),
                    details: details([
                        ("kind", "misconfiguration"),
                        ("target", &result.target),
                        ("id", &misconfiguration.id),
                        ("description", &misconfiguration.description),
                        ("message", &misconfiguration.message),
                    ]),
                });
            }
        }

        findings
    }

    async fn scan_clamav(&self, image_ref: &str) -> Vec<Finding> {
        if let Err(error) = tokio::fs::create_dir_all(&self.work_root).await {
            return vec![failure_finding(SCANNER_CLAMAV, &error.to_string())];
        }

        let dir = self
            .work_root
            .join(format!("scan-{}", uuid::Uuid::new_v4()));
        if let Err(error) = tokio::fs::create_dir_all(&dir).await {
            return vec![failure_finding(SCANNER_CLAMAV, &error.to_string())];
        }

        let container_name = format!(
            "stealth-scan-{}",
            dir.file_name()
                .map(|name| name.to_string_lossy().into_owned())
                .unwrap_or_default()
        );
        let result = self
            .scan_clamav_inner(image_ref, &dir, &container_name)
            .await;
        let _ = self
            .executor
            .output(Options::new("docker").args(["rm", "--force", &container_name]))
            .await;
        let _ = tokio::fs::remove_dir_all(&dir).await;
        result
    }

    async fn scan_clamav_inner(
        &self,
        image_ref: &str,
        dir: &Path,
        container_name: &str,
    ) -> Vec<Finding> {
        if let Err(error) = self
            .executor
            .output(Options::new("docker").args(["create", "--name", container_name, image_ref]))
            .await
        {
            return vec![failure_finding(SCANNER_CLAMAV, &error.to_string())];
        }

        let archive = dir.join("rootfs.tar");
        if let Err(error) = self
            .executor
            .output_to_file(
                Options::new("docker").args(["export", container_name]),
                &archive,
            )
            .await
        {
            return vec![failure_finding(SCANNER_CLAMAV, &error.to_string())];
        }

        let rootfs = dir.join("rootfs");
        if let Err(error) = tokio::fs::create_dir_all(&rootfs).await {
            return vec![failure_finding(SCANNER_CLAMAV, &error.to_string())];
        }
        if let Err(error) = self
            .executor
            .output(Options::new(&self.extract_bin).args(vec![
                "-xf".to_owned(),
                archive.to_string_lossy().into_owned(),
                "-C".to_owned(),
                rootfs.to_string_lossy().into_owned(),
            ]))
            .await
        {
            return vec![failure_finding(SCANNER_CLAMAV, &error.to_string())];
        }

        let output = self
            .executor
            .output(Options::new(&self.clam_bin).args(vec![
                "--recursive".to_owned(),
                "--infected".to_owned(),
                "--no-summary".to_owned(),
                rootfs.to_string_lossy().into_owned(),
            ]))
            .await;

        let (output, scan_error) = match output {
            Ok(output) => (output, None),
            // ClamAV exits non-zero after printing the files it found, so the
            // captured output is parsed before the status is considered.
            Err(error) => {
                let stdout = error.stdout().to_owned();
                (stdout, Some(error.to_string()))
            }
        };
        let findings = parse_clamav(&output);
        if scan_error.is_some() && findings.is_empty() {
            return vec![failure_finding(
                SCANNER_CLAMAV,
                scan_error.as_deref().unwrap_or_default(),
            )];
        }

        findings
    }
}

#[derive(Deserialize)]
struct TrivyReport {
    #[serde(default, rename = "Results")]
    results: Vec<TrivyResult>,
}

#[derive(Deserialize)]
struct TrivyResult {
    #[serde(default, rename = "Target")]
    target: String,
    #[serde(default, rename = "Vulnerabilities")]
    vulnerabilities: Vec<TrivyVulnerability>,
    #[serde(default, rename = "Secrets")]
    secrets: Vec<TrivySecret>,
    #[serde(default, rename = "Misconfigurations")]
    misconfigurations: Vec<TrivyMisconfiguration>,
}

#[derive(Deserialize, Default)]
struct TrivyVulnerability {
    #[serde(default, rename = "VulnerabilityID")]
    vulnerability_id: String,
    #[serde(default, rename = "PkgName")]
    pkg_name: String,
    #[serde(default, rename = "InstalledVersion")]
    installed_version: String,
    #[serde(default, rename = "FixedVersion")]
    fixed_version: String,
    #[serde(default, rename = "Severity")]
    severity: String,
    #[serde(default, rename = "Title")]
    title: String,
    #[serde(default, rename = "Description")]
    description: String,
}

#[derive(Deserialize, Default)]
struct TrivySecret {
    #[serde(default, rename = "RuleID")]
    rule_id: String,
    #[serde(default, rename = "Category")]
    category: String,
    #[serde(default, rename = "Severity")]
    severity: String,
    #[serde(default, rename = "Title")]
    title: String,
}

#[derive(Deserialize, Default)]
struct TrivyMisconfiguration {
    #[serde(default, rename = "ID")]
    id: String,
    #[serde(default, rename = "Title")]
    title: String,
    #[serde(default, rename = "Severity")]
    severity: String,
    #[serde(default, rename = "Description")]
    description: String,
    #[serde(default, rename = "Message")]
    message: String,
}

fn details<const N: usize>(entries: [(&str, &str); N]) -> Map<String, Value> {
    let mut map = Map::with_capacity(N);
    for (key, value) in entries {
        map.insert(key.to_owned(), Value::String(value.to_owned()));
    }
    map
}

fn first_non_empty(values: &[&str]) -> String {
    values
        .iter()
        .find(|value| !value.trim().is_empty())
        .map(|value| (*value).to_owned())
        .unwrap_or_default()
}

pub fn parse_clamav(output: &str) -> Vec<Finding> {
    let mut findings = Vec::new();
    for raw in output.lines() {
        let line = raw.trim();
        let Some(body) = line.strip_suffix(" FOUND") else {
            continue;
        };
        let Some(separator) = body.rfind(": ") else {
            continue;
        };

        let mut details = Map::new();
        details.insert("kind".to_owned(), Value::String("malware".to_owned()));
        details.insert(
            "path".to_owned(),
            Value::String(body[..separator].trim().to_owned()),
        );
        findings.push(Finding {
            scanner: SCANNER_CLAMAV.to_owned(),
            severity: "high".to_owned(),
            title: body[separator + 2..].trim().to_owned(),
            details,
        });
    }

    findings
}

fn failure_finding(scanner: &str, error: &str) -> Finding {
    let mut details = Map::new();
    details.insert("kind".to_owned(), Value::String("scan_error".to_owned()));
    details.insert("error".to_owned(), Value::String(error.to_owned()));
    Finding {
        scanner: scanner.to_owned(),
        severity: "info".to_owned(),
        title: format!("The {scanner} scan could not run"),
        details,
    }
}

pub fn normalize_severity(value: &str) -> String {
    match value.trim().to_lowercase().as_str() {
        "critical" => "critical",
        "high" => "high",
        "medium" => "medium",
        "low" => "low",
        "info" => "info",
        _ => "unknown",
    }
    .to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_clamav_findings() {
        let findings = parse_clamav(
            "/tmp/rootfs/evil.sh: Eicar-Test-Signature FOUND\n\
             /tmp/rootfs/clean.txt: OK\n",
        );
        assert_eq!(findings.len(), 1);
        assert_eq!(findings[0].title, "Eicar-Test-Signature");
        assert_eq!(findings[0].severity, "high");
        assert_eq!(
            findings[0].details.get("path").and_then(Value::as_str),
            Some("/tmp/rootfs/evil.sh")
        );
        assert_eq!(
            findings[0].details.get("kind").and_then(Value::as_str),
            Some("malware")
        );
    }

    #[test]
    fn normalizes_unknown_severities() {
        assert_eq!(normalize_severity("CRITICAL"), "critical");
        assert_eq!(normalize_severity("nonsense"), "unknown");
        assert_eq!(normalize_severity(""), "unknown");
    }

    #[test]
    fn a_failed_scan_is_an_informational_finding() {
        let finding = failure_finding(SCANNER_TRIVY, "trivy missing");
        assert_eq!(finding.severity, "info");
        assert_eq!(
            finding.details.get("kind").and_then(Value::as_str),
            Some("scan_error")
        );
    }
}
