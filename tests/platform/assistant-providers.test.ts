import { describe, expect, it } from "vitest";
import {
  normalizeProviderBaseUrl,
  normalizeProviderLabel,
} from "@/lib/platform/assistant/provider-config";

/**
 * The Rust agent appends `/chat/completions` and `/models` to this value, so a
 * trailing slash or a non-HTTP scheme would silently break every run.
 */

describe("provider configuration", () => {
  it("normalizes a URL the agent can append to", () => {
    expect(normalizeProviderBaseUrl("  http://host.docker.internal:20128/v1/// ")).toBe(
      "http://host.docker.internal:20128/v1",
    );
    expect(normalizeProviderBaseUrl("https://api.example.com/v1")).toBe(
      "https://api.example.com/v1",
    );
  });

  it("rejects an empty, relative, or non-HTTP URL", () => {
    expect(() => normalizeProviderBaseUrl("")).toThrow();
    expect(() => normalizeProviderBaseUrl("/v1")).toThrow();
    expect(() => normalizeProviderBaseUrl("file:///etc/passwd")).toThrow();
    expect(() => normalizeProviderBaseUrl("ftp://example.com/v1")).toThrow();
  });

  it("bounds the label so a paste cannot bloat the row", () => {
    expect(normalizeProviderLabel("  9router ")).toBe("9router");
    expect(() => normalizeProviderLabel("")).toThrow();
    expect(() => normalizeProviderLabel("x".repeat(81))).toThrow();
  });
});
