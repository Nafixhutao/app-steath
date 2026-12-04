use laravel::config::Section;

/// The Platform Admin allowlist and the domain suffix for Platform Subdomains.
#[derive(Clone, Section)]
pub struct Platform {
    #[env("PLATFORM_ADMIN_EMAILS", separator = ",")]
    pub admin_emails: Vec<String>,

    #[env("PLATFORM_DOMAIN", default = "localhost")]
    pub platform_domain: String,
}
