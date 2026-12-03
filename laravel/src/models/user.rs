use laravel::auth::{Authenticatable, RememberToken};
use laravel::hash::PasswordHash;
use laravel::mail::Address;
use laravel::model::model;
use laravel::time::Timestamp;

/// The application's user row, kept in the migrated `"user"` table.
///
/// The table keeps its original name and text UUID primary key. Laravel's session
/// guard reads and writes the password and remember token on this row.
#[model(table = "user")]
pub struct User {
    pub id: String,
    pub name: String,
    pub email: String,
    #[column("emailVerified")]
    #[default]
    pub email_verified: bool,
    pub image: Option<String>,
    #[column("createdAt")]
    pub created_at: Timestamp,
    #[column("updatedAt")]
    pub updated_at: Timestamp,
    pub username: Option<String>,
    #[column("displayUsername")]
    pub display_username: Option<String>,
    #[column("platformAdmin")]
    #[default]
    pub platform_admin: bool,
    #[serde(skip)]
    pub password: Option<PasswordHash>,
    #[serde(skip)]
    pub remember_token: Option<RememberToken>,
}

impl User {
    pub fn is_platform_admin(&self) -> bool {
        self.platform_admin
    }
}

impl Authenticatable for User {
    type Id = String;

    fn auth_id(&self) -> String {
        self.id.clone()
    }

    fn auth_password(&self) -> Option<&PasswordHash> {
        self.password.as_ref()
    }

    fn remember_token(&self) -> Option<&str> {
        self.remember_token.as_ref().map(RememberToken::as_str)
    }
}

impl From<&User> for Address {
    fn from(user: &User) -> Self {
        Address::new(&user.email).with_name(&user.name)
    }
}
