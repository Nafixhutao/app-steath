import { ApiError } from "@/lib/platform/api-error";

/**
 * Validation shared by the store and the API routes. It stays free of database
 * imports so the rules can be tested without a running PostgreSQL.
 */

const MAX_BASE_URL = 2_048;

/**
 * A provider base URL is used by the Rust agent exactly as written, so it must
 * never carry a trailing slash (the agent appends `/chat/completions`) and it
 * must be an HTTP endpoint the container can reach.
 */
export function normalizeProviderBaseUrl(value: unknown): string {
  const raw = typeof value === "string" ? value.trim() : "";

  if (!raw) {
    throw new ApiError(400, "invalid_provider_url", "Enter the provider base URL.");
  }
  if (raw.length > MAX_BASE_URL) {
    throw new ApiError(400, "invalid_provider_url", "The provider base URL is too long.");
  }

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ApiError(
      400,
      "invalid_provider_url",
      "Enter a full URL such as http://host.docker.internal:20128/v1.",
    );
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new ApiError(400, "invalid_provider_url", "The provider URL must use http or https.");
  }
  if (!url.hostname) {
    throw new ApiError(400, "invalid_provider_url", "The provider URL has no host.");
  }

  return raw.replace(/\/+$/, "");
}

/** A provider label is UI-only; bound it so a paste cannot bloat the row. */
export function normalizeProviderLabel(value: unknown): string {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) {
    throw new ApiError(400, "invalid_provider_label", "Enter a provider name.");
  }
  if (raw.length > 80) {
    throw new ApiError(400, "invalid_provider_label", "The provider name is too long.");
  }
  return raw;
}
