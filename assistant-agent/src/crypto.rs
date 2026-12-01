use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use rand::RngCore;

/// Sealed secrets shared with the Control Plane. The format is byte-for-byte
/// the one `lib/platform/secrets.ts` writes, because a provider created before
/// this port must stay readable and a key written here must stay readable by
/// any Node code that still touches the same column:
///
///   v1.<iv base64>.<tag base64>.<ciphertext base64>
const VERSION: &str = "v1";

#[derive(Debug)]
pub enum CryptoError {
    /// No ENV_ENCRYPTION_KEY, so nothing can be sealed or opened.
    NotConfigured,
    /// The configured key does not decode to 32 bytes.
    InvalidKey,
    /// Tampered ciphertext, or sealed with a different key.
    Unreadable,
}

impl CryptoError {
    pub fn status(&self) -> u16 {
        match self {
            CryptoError::NotConfigured | CryptoError::InvalidKey => 503,
            CryptoError::Unreadable => 500,
        }
    }

    pub fn code(&self) -> &'static str {
        match self {
            CryptoError::NotConfigured | CryptoError::InvalidKey => "encryption_not_configured",
            CryptoError::Unreadable => "environment_variable_unreadable",
        }
    }

    pub fn message(&self) -> &'static str {
        match self {
            CryptoError::NotConfigured => {
                "ENV_ENCRYPTION_KEY is not set, so provider keys cannot be stored."
            }
            CryptoError::InvalidKey => {
                "ENV_ENCRYPTION_KEY must decode to 32 bytes (64 hex characters or base64)."
            }
            CryptoError::Unreadable => {
                "A stored provider key could not be read with the configured encryption key."
            }
        }
    }
}

fn key() -> Result<[u8; 32], CryptoError> {
    let raw = std::env::var("ENV_ENCRYPTION_KEY")
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .ok_or(CryptoError::NotConfigured)?;

    let bytes = if raw.len() == 64 && raw.chars().all(|character| character.is_ascii_hexdigit()) {
        hex::decode(&raw).map_err(|_| CryptoError::InvalidKey)?
    } else {
        STANDARD
            .decode(raw.as_bytes())
            .map_err(|_| CryptoError::InvalidKey)?
    };

    if bytes.len() != 32 {
        return Err(CryptoError::InvalidKey);
    }
    let mut key = [0u8; 32];
    key.copy_from_slice(&bytes);
    Ok(key)
}

pub fn encrypt(plaintext: &str) -> Result<String, CryptoError> {
    let cipher = Aes256Gcm::new_from_slice(&key()?).map_err(|_| CryptoError::InvalidKey)?;
    let mut iv = [0u8; 12];
    rand::rngs::OsRng.fill_bytes(&mut iv);
    let sealed = cipher
        .encrypt(Nonce::from_slice(&iv), plaintext.as_bytes())
        .map_err(|_| CryptoError::Unreadable)?;
    // aes-gcm returns ciphertext||tag; the shared format keeps the tag apart.
    let (ciphertext, tag) = sealed.split_at(sealed.len() - 16);
    Ok(format!(
        "{VERSION}.{}.{}.{}",
        STANDARD.encode(iv),
        STANDARD.encode(tag),
        STANDARD.encode(ciphertext),
    ))
}

pub fn decrypt(payload: &str) -> Result<String, CryptoError> {
    let parts: Vec<&str> = payload.split('.').collect();
    if parts.len() != 4 || parts[0] != VERSION {
        return Err(CryptoError::Unreadable);
    }
    let iv = STANDARD
        .decode(parts[1])
        .map_err(|_| CryptoError::Unreadable)?;
    let tag = STANDARD
        .decode(parts[2])
        .map_err(|_| CryptoError::Unreadable)?;
    let ciphertext = STANDARD
        .decode(parts[3])
        .map_err(|_| CryptoError::Unreadable)?;
    if iv.len() != 12 || tag.len() != 16 {
        return Err(CryptoError::Unreadable);
    }

    let mut sealed = ciphertext;
    sealed.extend_from_slice(&tag);
    let cipher = Aes256Gcm::new_from_slice(&key()?).map_err(|_| CryptoError::InvalidKey)?;
    let plaintext = cipher
        .decrypt(Nonce::from_slice(&iv), sealed.as_ref())
        .map_err(|_| CryptoError::Unreadable)?;
    String::from_utf8(plaintext).map_err(|_| CryptoError::Unreadable)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Fixed key so the test does not depend on the deployment environment.
    fn with_key() {
        std::env::set_var(
            "ENV_ENCRYPTION_KEY",
            "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f",
        );
    }

    #[test]
    fn round_trips_a_secret() {
        with_key();
        let sealed = encrypt("sk-live-value").expect("encrypt");
        assert!(sealed.starts_with("v1."));
        assert_eq!(decrypt(&sealed).expect("decrypt"), "sk-live-value");
    }

    #[test]
    fn rejects_a_tampered_payload() {
        with_key();
        let sealed = encrypt("sk-live-value").expect("encrypt");
        let mut parts: Vec<&str> = sealed.split('.').collect();
        let flipped = if parts[3].starts_with('A') { "B" } else { "A" };
        let rebuilt = format!("{}.{}.{}.{}{}", parts[0], parts[1], parts[2], flipped, &parts[3][1..]);
        parts = rebuilt.split('.').collect();
        assert!(decrypt(&parts.join(".")).is_err());
    }
}
