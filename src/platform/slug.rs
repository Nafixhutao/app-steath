use unicode_normalization::UnicodeNormalization;

pub const MAX_SLUG_LENGTH: usize = 40;

/// Builds a URL-safe slug from a free-form name, matching the TypeScript
/// implementation the old console used: lowercase, strip accents, collapse
/// every non-alphanumeric run to one hyphen, then trim and truncate.
pub fn slugify(value: &str) -> String {
    let mut normalized = String::new();
    for character in value.nfkd() {
        if unicode_normalization::char::is_combining_mark(character) {
            continue;
        }
        normalized.extend(character.to_lowercase());
    }

    let mut slug = String::with_capacity(MAX_SLUG_LENGTH);
    let mut pending_hyphen = false;

    for character in normalized.chars() {
        if character.is_ascii_alphanumeric() {
            if pending_hyphen && !slug.is_empty() {
                slug.push('-');
            }
            pending_hyphen = false;
            slug.push(character);
        } else {
            pending_hyphen = true;
        }

        if slug.len() >= MAX_SLUG_LENGTH {
            break;
        }
    }

    while slug.ends_with('-') {
        slug.pop();
    }

    slug.truncate(MAX_SLUG_LENGTH);
    slug
}
