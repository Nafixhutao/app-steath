//! The Rust port of `lib/platform/assistant/redact.ts`.
//!
//! Every tool result passes through `redact` before it reaches the model, so the
//! port keeps the original's conservative behavior: email locals are masked,
//! credential-shaped strings are replaced, and everything else is untouched.
//!
//! JS runs these patterns without the `u` flag, so `\b` is an ASCII word
//! boundary. `(?-u:\b)` keeps that meaning while the classes stay Unicode-aware
//! like their JS counterparts.

#![forbid(unsafe_code)]

use std::sync::OnceLock;

use regex::Regex;

const EMAIL: &str = concat!(
    r"(?-u:\b)([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@",
    r"([A-Za-z0-9.-]+\.[A-Za-z]{2,})(?-u:\b)"
);

/// Case-sensitive patterns, in the original's order. Only the last one is
/// compiled with `i`, exactly like the source.
const SECRETS: &[&str] = &[
    r"(?-u:\b)sk-[A-Za-z0-9_-]{16,}(?-u:\b)",
    r"(?-u:\b)(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}(?-u:\b)",
    r"(?-u:\b)github_pat_[A-Za-z0-9_]{20,}(?-u:\b)",
    r"(?-u:\b)AKIA[0-9A-Z]{16}(?-u:\b)",
    r"(?-u:\b)eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}(?-u:\b)",
    r"(?-u:\b)[Bb]earer\s+[A-Za-z0-9._~+/=-]{16,}",
    r"(?-u:\b)(?:postgres(?:ql)?|mysql|redis|mongodb(?:\+srv)?)://[^\s:@/]+:[^\s@/]+@",
];

/// The key/value pattern is the only one written with `/gi` in the source.
const SENSITIVE: &str = concat!(
    r"(?-u:\b)(?:password|passwd|secret|api[_-]?key|token|authorization)",
    r#"\s*[:=]\s*["']?[^\s"',]{8,}"#
);

static EMAIL_RE: OnceLock<Result<Regex, String>> = OnceLock::new();
static SECRET_RES: OnceLock<Result<Vec<Regex>, String>> = OnceLock::new();

fn compile(source: &str) -> Result<Regex, String> {
    Regex::new(source).map_err(|error| format!("SyntaxError: {error}"))
}

fn email_re() -> Result<&'static Regex, String> {
    EMAIL_RE
        .get_or_init(|| compile(EMAIL))
        .as_ref()
        .map_err(Clone::clone)
}

fn secret_res() -> Result<&'static [Regex], String> {
    SECRET_RES
        .get_or_init(|| {
            let mut patterns: Vec<Regex> = SECRETS
                .iter()
                .map(|pattern| compile(pattern))
                .collect::<Result<_, _>>()?;
            patterns.push(compile(&format!("(?i){SENSITIVE}"))?);
            Ok(patterns)
        })
        .as_ref()
        .map(|patterns| patterns.as_slice())
        .map_err(Clone::clone)
}

fn redact_secrets(text: &str) -> Result<String, String> {
    let mut out = text.to_string();
    for pattern in secret_res()? {
        out = pattern
            .replace_all(&out, |captures: &regex::Captures<'_>| {
                let matched = captures.get(0).map_or("", |hit| hit.as_str());
                // A value that already carries the marker is left alone, so a
                // second pass cannot mangle an earlier replacement.
                if matched.to_lowercase().contains("[redacted") {
                    matched.to_string()
                } else {
                    "[redacted-secret]".to_string()
                }
            })
            .into_owned();
    }
    Ok(out)
}

/// Port of `redact` (`lib/platform/assistant/redact.ts:56`).
pub fn redact(text: String) -> Result<String, String> {
    let masked = email_re()?.replace_all(&text, "$1***@$2").into_owned();
    redact_secrets(&masked)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn masks_the_local_part_and_keeps_the_domain() {
        assert_eq!(
            redact("contact nafi@example.com for details".into()).expect("redact"),
            "contact n***@example.com for details"
        );
    }

    #[test]
    fn replaces_keys_tokens_and_dsn_passwords() {
        let text = [
            "key sk-f6a6ebf33ea795e2-uvc0z5-8dcdb44f",
            "token ghp_abcdefghijklmnopqrstuvwxyz012345",
            "dsn postgresql://stealth:hunter2@db:5432/app",
        ]
        .join("\n");
        let out = redact(text).expect("redact");
        assert!(!out.contains("sk-f6a6ebf33ea795e2"));
        assert!(!out.contains("ghp_abcdefghijklmnop"));
        assert!(!out.contains("hunter2"));
        assert_eq!(out.matches("[redacted-secret]").count(), 3);
    }

    #[test]
    fn leaves_ordinary_text_alone() {
        let text = "build failed at 2026-12-01T00:00:00Z: exit code 1; see logs";
        assert_eq!(redact(text.into()).expect("redact"), text);
    }
}
