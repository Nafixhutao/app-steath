import { describe, expect, it } from "vitest";
import { resolveActiveOrganization } from "@/components/identity";
import { identityOf, landingPath } from "@/lib/identity";

describe("resolveActiveOrganization", () => {
  const older = { id: "org-old", name: "Old", createdAt: "2025-01-01T00:00:00.000Z" };
  const newer = { id: "org-new", name: "New", createdAt: "2026-01-01T00:00:00.000Z" };

  it("prefers the explicitly active Organization even when it is not first", () => {
    expect(resolveActiveOrganization([newer, older], "org-old")).toBe(older);
    expect(resolveActiveOrganization([older, newer], "org-new")).toBe(newer);
  });

  it("falls back to the oldest Organization, matching the sign-up trigger", () => {
    expect(resolveActiveOrganization([newer, older], null)).toBe(older);
    expect(resolveActiveOrganization([newer, older], "missing")).toBe(older);
  });

  it("uses the id as a stable tie-breaker for equal timestamps", () => {
    const first = { id: "a", createdAt: "2025-01-01T00:00:00.000Z" };
    const second = { id: "b", createdAt: "2025-01-01T00:00:00.000Z" };

    expect(resolveActiveOrganization([second, first], null)).toBe(first);
  });

  it("returns undefined when there is no list", () => {
    expect(resolveActiveOrganization(undefined, "org-old")).toBeUndefined();
    expect(resolveActiveOrganization([], "org-old")).toBeUndefined();
  });
});

describe("landingPath", () => {
  it("sends a Platform Admin to /admin even when a returnTo points at the dashboard", () => {
    process.env.PLATFORM_ADMIN_EMAILS = "admin@example.test";

    try {
      const identity = identityOf({ id: "admin", email: "admin@example.test" });
      expect(identity.kind).toBe("platformAdmin");
      expect(landingPath(identity, "/dashboard/projects")).toBe("/admin");
    } finally {
      process.env.PLATFORM_ADMIN_EMAILS = "";
    }
  });

  it("keeps a tenant's requested destination", () => {
    const identity = identityOf({ id: "user", email: "user@example.test" });

    expect(identity.kind).toBe("tenant");
    expect(landingPath(identity, "/dashboard/services")).toBe("/dashboard/services");
    expect(landingPath(identity, null)).toBe("/dashboard");
  });
});
