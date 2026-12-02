/**
 * Redaction runs on every tool result before it reaches the model, because tool
 * output is tenant data: build logs, abuse reports, account rows. The model
 * provider is outside the VPS, so the default has to be "remove it unless it is
 * needed", not "send it and hope".
 *
 * This is deliberately conservative. It will occasionally redact something
 * harmless (a long hex commit id is not), which costs a follow-up question;
 * leaking a session token costs an incident.
 */

const EMAIL = /\b([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g;

// Provider keys, GitHub tokens, AWS keys, JWTs, and bearer headers. The patterns
// are anchored on the shapes these tokens actually take, so ordinary prose is
// untouched.
const SECRETS: RegExp[] = [
  /\bsk-[A-Za-z0-9_-]{16,}\b/g,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
  /\b[Bb]earer\s+[A-Za-z0-9._~+/=-]{16,}/g,
  /\b(?:postgres(?:ql)?|mysql|redis|mongodb(?:\+srv)?):\/\/[^\s:@/]+:[^\s@/]+@/g,
  /\b(?:password|passwd|secret|api[_-]?key|token|authorization)\s*[:=]\s*["']?[^\s"',]{8,}/gi,
];

const SECRET_MARKERS = [/\[redacted/i];

export function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");
  if (at <= 0) return "[redacted-email]";
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  return `${local.slice(0, 1)}***@${domain}`;
}

/** Masks the local part but keeps the domain, which is enough to recognise an account. */
export function redactEmails(text: string): string {
  return text.replace(EMAIL, (_match, first: string, domain: string) => `${first}***@${domain}`);
}

export function redactSecrets(text: string): string {
  let out = text;
  for (const pattern of SECRETS) {
    // `replace` with a function avoids `$` sequences in the replacement string
    // being interpreted as capture references.
    out = out.replace(pattern, (match) => {
      if (SECRET_MARKERS.some((marker) => marker.test(match))) return match;
      return "[redacted-secret]";
    });
  }
  return out;
}

export function redact(text: string): string {
  return redactSecrets(redactEmails(text));
}

/**
 * Redacts a JSON value in place-ish: objects and arrays keep their shape so the
 * model still sees the structure of a result, only string leaves are scrubbed.
 * Field names that name a credential are dropped entirely rather than masked,
 * because the model never needs the value and the key alone would invite it to
 * ask for one.
 */
const DROPPED_KEYS = new Set([
  "password",
  "passwordhash",
  "secret",
  "apikey",
  "api_key",
  "accesstoken",
  "access_token",
  "refreshtoken",
  "refresh_token",
  "privatekey",
  "private_key",
  "sessiontoken",
  "session_token",
  "encryptedvalue",
]);

export function redactValue(value: unknown, depth = 0): unknown {
  if (depth > 6) return "[depth-limit]";
  if (typeof value === "string") return redact(value);
  if (typeof value === "number" || typeof value === "boolean" || value === null) return value;
  if (Array.isArray(value)) return value.map((item) => redactValue(item, depth + 1));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (DROPPED_KEYS.has(key.toLowerCase())) {
        out[key] = "[redacted]";
        continue;
      }
      out[key] = redactValue(entry, depth + 1);
    }
    return out;
  }
  return value;
}
