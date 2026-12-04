use crate::config::platform::Platform;

/// Platform Admin is an allowlist, not a tenant role: the User row carries the
/// decision so the personal-Organization trigger can skip it.
pub fn is_platform_admin(email: &str) -> bool {
    laravel::config()
        .section::<Platform>()
        .admin_emails
        .iter()
        .any(|candidate| candidate.trim().eq_ignore_ascii_case(email.trim()))
}
