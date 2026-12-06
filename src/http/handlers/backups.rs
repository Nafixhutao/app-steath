use laravel::auth::Authenticated;
use laravel::http::{IntoResponse, Streamed, header};
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;
use laravel::stream::StreamExt;
use laravel::validation::ValidRequest;
use tokio::io::AsyncReadExt;

use crate::models::User;
use crate::platform::backup_storage::{self, ArtifactStream};
use crate::platform::backups;
use crate::platform::capabilities::{Capability, allows};
use crate::platform::organization_context;
use crate::platform::restores;

#[laravel::input]
#[validate(anyone)]
pub struct RestoreForm {
    #[validate(required)]
    pub confirmation: String,
}

pub async fn index(user: Authenticated<User>, session: Session) -> laravel::Result<Page> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    let board = backups::list_backups(&context.organization.id).await?;
    let restores = backups::list_restores(&context.organization.id).await?;

    Ok(inertia::render(
        "Backups/Index",
        props! {
            user => user,
            organization => &context.organization,
            member => &context.member,
            backups => board.backups,
            storage_provider => board.storage_provider,
            restores => restores.restores,
            can_manage => allows(&context.member.role, Capability::Manage),
        },
    ))
}

pub async fn download(
    user: Authenticated<User>,
    session: Session,
    Params(backup_id): Params<String>,
) -> laravel::Result<Response> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    if !allows(&context.member.role, Capability::Manage) {
        laravel::abort!(403, "Role ini tidak boleh mengunduh Backup.");
    }

    let meta = backups::get_download_meta(&context.organization.id, &backup_id).await?;
    let stream = backup_storage::open_stream(&meta.storage_key, meta.provider)
        .await
        .map_err(|_| laravel::abort_with(StatusCode::NOT_FOUND, "File Backup tidak ditemukan."))?;

    let safe_id: String = meta
        .id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    let ext = if meta.target_type == "volume" {
        "tar.gz"
    } else {
        "sql.gz"
    };
    let filename = format!("stealth-backup-{safe_id}.{ext}");

    let streamed = Streamed::channel(async move |sender| {
        match stream {
            ArtifactStream::File(mut file) => {
                let mut buf = vec![0u8; 64 * 1024];
                loop {
                    let read = file.read(&mut buf).await?;
                    if read == 0 {
                        break;
                    }
                    sender.send(buf[..read].to_vec()).await?;
                }
            }
            ArtifactStream::Http(http_stream) => {
                let mut chunks = http_stream.chunks();
                while let Some(chunk) = chunks.next().await {
                    let chunk = chunk.map_err(|error| laravel::Error::msg(error.to_string()))?;
                    sender.send(chunk).await?;
                }
            }
        }
        Ok(())
    })
    .content_type("application/octet-stream");

    let mut response = streamed.into_response();
    if let Ok(disposition) = header::HeaderValue::from_str(&format!("attachment; filename=\"{filename}\"")) {
        response.headers_mut().insert(header::CONTENT_DISPOSITION, disposition);
    }

    Ok(response)
}

pub async fn restore(
    user: Authenticated<User>,
    session: Session,
    Params(backup_id): Params<String>,
    input: ValidRequest<RestoreForm>,
) -> laravel::Result<Redirect> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    if !allows(&context.member.role, Capability::Manage) {
        laravel::abort!(403, "Role ini tidak boleh memulihkan Backup.");
    }

    restores::create_restore(&context.organization.id, &user.id, &backup_id, &input.confirmation).await?;

    Ok(Redirect::to("/dashboard/backups"))
}
