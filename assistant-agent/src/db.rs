use std::sync::Arc;

use tokio::sync::Mutex;
use tokio_postgres::{Client, NoTls};

/// A lazily reconnecting PostgreSQL handle.
///
/// The first version connected once at startup and kept the dead client after
/// PostgreSQL restarted, so every tool and storage call failed until the
/// container was restarted too. This handle drops the client when its
/// connection task ends and dials again on the next use.
pub struct Database {
    url: String,
    slot: Arc<Mutex<Option<Arc<Client>>>>,
}

impl Database {
    pub fn new(url: String) -> Self {
        Self {
            url,
            slot: Arc::new(Mutex::new(None)),
        }
    }

    /// Returns a live client, connecting if the previous one is gone. Callers
    /// keep the `Arc` for one operation; the next call re-checks the slot.
    pub async fn get(&self) -> Result<Arc<Client>, String> {
        let mut slot = self.slot.lock().await;
        if let Some(client) = slot.as_ref() {
            return Ok(client.clone());
        }

        let (client, connection) = tokio_postgres::connect(&self.url, NoTls)
            .await
            .map_err(|error| error.to_string())?;
        let client = Arc::new(client);
        *slot = Some(client.clone());

        let slot = self.slot.clone();
        let watched = client.clone();
        tokio::spawn(async move {
            if let Err(error) = connection.await {
                eprintln!("assistant database connection ended: {error}");
            }
            let mut slot = slot.lock().await;
            if slot
                .as_ref()
                .is_some_and(|current| Arc::ptr_eq(current, &watched))
            {
                *slot = None;
            }
        });

        Ok(client)
    }
}
