use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::Engine;
use base64::engine::general_purpose::STANDARD as BASE64;
use laravel::config::Section;
use laravel::errors::Status;

/// What the API shows instead of a value. Fixed length, so it leaks neither the
/// value nor its size.
pub const MASKED_VALUE: &str = "********";

/// The `v1.<iv>.<tag>.<ciphertext>` format the old console wrote.
const VERSION: &str = "v1";
const KEY_BYTES: usize = 32;
const IV_BYTES: usize = 12;
const TAG_BYTES: usize = 16;

#[derive(Clone, Section)]
pub struct Encryption {
    #[env("ENV_ENCRYPTION_KEY")]
    pub key: Option<String>,
}

#[derive(Debug, thiserror::Error, Status)]
#[error("{0}")]
#[status(503)]
pub struct EncryptionNotConfigured(pub String);

#[derive(Debug, thiserror::Error, Status)]
#[error("Environment Variable yang tersimpan tidak bisa dibaca dengan kunci enkripsi ini.")]
#[status(500)]
pub struct Unreadable;

/// Accepts 64 hex characters or base64 that decodes to exactly 32 bytes.
fn key() -> laravel::Result<[u8; KEY_BYTES]> {
    let configured = laravel::config()
        .section::<Encryption>()
        .key
        .clone()
        .unwrap_or_default()
        .trim()
        .to_owned();

    if configured.is_empty() {
        return Err(EncryptionNotConfigured(
            "ENV_ENCRYPTION_KEY belum diset, jadi nilai Environment Variable tidak bisa disimpan.".to_owned(),
        )
        .into());
    }

    let bytes = if configured.len() == 64 && configured.chars().all(|c| c.is_ascii_hexdigit()) {
        hex::decode(&configured).map_err(|_| {
            EncryptionNotConfigured("ENV_ENCRYPTION_KEY harus berupa 64 karakter hex atau base64 32 byte.".to_owned())
        })?
    } else {
        BASE64.decode(&configured).map_err(|_| {
            EncryptionNotConfigured("ENV_ENCRYPTION_KEY harus berupa 64 karakter hex atau base64 32 byte.".to_owned())
        })?
    };

    if bytes.len() != KEY_BYTES {
        return Err(EncryptionNotConfigured(
            "ENV_ENCRYPTION_KEY harus berupa 64 karakter hex atau base64 32 byte.".to_owned(),
        )
        .into());
    }

    let mut key = [0u8; KEY_BYTES];
    key.copy_from_slice(&bytes);
    Ok(key)
}

/// The decoded 32-byte key. Exposed for derivations that must stay compatible
/// with values the old console signed, such as phpMyAdmin SSO tokens.
pub fn key_material() -> laravel::Result<[u8; KEY_BYTES]> {
    key()
}

/// Seals a value: `v1.<iv>.<tag>.<ciphertext>` with each part base64.
pub fn encrypt(plaintext: &str) -> laravel::Result<String> {
    let cipher = Aes256Gcm::new_from_slice(&key()?)
        .map_err(|_| EncryptionNotConfigured("ENV_ENCRYPTION_KEY tidak valid.".to_owned()))?;

    let mut iv = [0u8; IV_BYTES];
    getrandom::fill(&mut iv).map_err(|_| laravel::Error::msg("Gagal membuat IV acak."))?;

    let nonce = Nonce::try_from(&iv[..]).map_err(|_| laravel::Error::msg("Panjang IV tidak valid."))?;

    let sealed = cipher
        .encrypt(&nonce, plaintext.as_bytes())
        .map_err(|_| laravel::Error::msg("Gagal mengenkripsi nilai."))?;

    let (ciphertext, tag) = sealed.split_at(sealed.len() - TAG_BYTES);

    Ok([
        VERSION.to_owned(),
        BASE64.encode(iv),
        BASE64.encode(tag),
        BASE64.encode(ciphertext),
    ]
    .join("."))
}

/// Opens a sealed value. Tampering or a different key fails the GCM check.
pub fn decrypt(payload: &str) -> laravel::Result<String> {
    let parts = payload.split('.').collect::<Vec<_>>();
    if parts.len() != 4 || parts[0] != VERSION {
        return Err(Unreadable.into());
    }

    let cipher = Aes256Gcm::new_from_slice(&key()?)
        .map_err(|_| EncryptionNotConfigured("ENV_ENCRYPTION_KEY tidak valid.".to_owned()))?;

    let iv = BASE64.decode(parts[1]).map_err(|_| Unreadable)?;
    let tag = BASE64.decode(parts[2]).map_err(|_| Unreadable)?;
    let ciphertext = BASE64.decode(parts[3]).map_err(|_| Unreadable)?;

    if iv.len() != IV_BYTES || tag.len() != TAG_BYTES {
        return Err(Unreadable.into());
    }

    let mut sealed = ciphertext;
    sealed.extend_from_slice(&tag);

    let nonce = Nonce::try_from(iv.as_slice()).map_err(|_| Unreadable)?;

    let plaintext = cipher.decrypt(&nonce, sealed.as_slice()).map_err(|_| Unreadable)?;

    String::from_utf8(plaintext).map_err(|_| Unreadable.into())
}
