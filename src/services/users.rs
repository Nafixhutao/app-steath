use std::sync::Arc;

use laravel::auth::{Authenticatable, RememberToken, UserProvider};
use laravel::container::Container;
use laravel::hash::PasswordHash;
use laravel::model::update;

use crate::models::User;

/// Finds the `"user"` rows by their text UUID and keeps the session guard's
/// password and remember token on the same row.
pub struct Users;

impl UserProvider for Users {
    type User = User;

    async fn find(&self, id: &<User as Authenticatable>::Id) -> laravel::Result<Option<User>> {
        User::find(id.clone()).await
    }

    async fn find_for_login(&self, login: &str) -> laravel::Result<Option<User>> {
        User::first_where(User::email.eq(login.to_lowercase())).await
    }

    async fn update_password(&self, user: &User, password: &PasswordHash) -> laravel::Result<()> {
        let mut user = user.clone();

        update!(user {
            password: Some(password.clone())
        })
        .await
    }

    async fn update_remember_token(&self, user: &User, token: &str) -> laravel::Result<()> {
        let mut user = user.clone();

        update!(user {
            remember_token: Some(RememberToken::from(token))
        })
        .await
    }

    fn __resolve(_container: Container) -> impl Future<Output = laravel::Result<Arc<Self>>> + Send {
        std::future::ready(Ok(Arc::new(Self)))
    }
}
