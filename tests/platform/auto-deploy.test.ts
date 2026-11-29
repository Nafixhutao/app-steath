import { describe, expect, it } from "vitest";
import {
  parseLsRemoteOutput,
  runAutoDeployPass,
  type AutoDeployCandidate,
  type AutoDeployIo,
} from "../../lib/platform/auto-deploy.ts";
import { ApiError } from "../../lib/platform/api-error.ts";

const SHA = "0123456789abcdef0123456789abcdef01234567";
const OTHER_SHA = "fedcba9876543210fedcba9876543210fedcba98";

function candidate(overrides: Partial<AutoDeployCandidate> = {}): AutoDeployCandidate {
  return {
    serviceId: "svc-1",
    organizationId: "org-1",
    repoUrl: "https://github.com/acme/web.git",
    branch: "main",
    ...overrides,
  };
}

/**
 * A pass against fakes: the test decides what the branch head is, whether the
 * claim wins, and how the Deployment call behaves, so no git, no network, and
 * no database is involved.
 */
function fakeIo(options: {
  candidates?: AutoDeployCandidate[];
  heads?: Record<string, string | Error>;
  claimed?: Set<string>;
  triggerError?: Error;
}) {
  const triggered: Array<{ serviceId: string; sha: string }> = [];
  const released: string[] = [];
  const logs: string[] = [];
  const claimed = options.claimed ?? new Set<string>();

  const io: AutoDeployIo = {
    listCandidates: async () => options.candidates ?? [candidate()],
    headSha: async (repoUrl) => {
      const head = options.heads?.[repoUrl] ?? SHA;
      if (head instanceof Error) throw head;
      return head;
    },
    claim: async (serviceId, sha) => {
      const key = `${serviceId}:${sha}`;
      if (claimed.has(key)) return false;
      claimed.add(key);
      return true;
    },
    release: async (serviceId, sha) => {
      released.push(serviceId);
      claimed.delete(`${serviceId}:${sha}`);
    },
    trigger: async (entry, sha) => {
      if (options.triggerError) throw options.triggerError;
      triggered.push({ serviceId: entry.serviceId, sha });
    },
    log: (message) => logs.push(message),
  };

  return { io, triggered, released, logs, claimed };
}

describe("runAutoDeployPass", () => {
  it("deploys the branch head when it moves", async () => {
    const { io, triggered } = fakeIo({});

    const counts = await runAutoDeployPass(io);

    expect(triggered).toEqual([{ serviceId: "svc-1", sha: SHA }]);
    expect(counts).toMatchObject({ checked: 1, triggered: 1, unchanged: 0, failed: 0 });
  });

  it("leaves a commit that was already acted on alone", async () => {
    const { io, triggered } = fakeIo({ claimed: new Set([`svc-1:${SHA}`]) });

    const counts = await runAutoDeployPass(io);

    expect(triggered).toEqual([]);
    expect(counts).toMatchObject({ unchanged: 1, triggered: 0 });
  });

  it("skips a Service whose branch does not exist", async () => {
    const { io, triggered } = fakeIo({ heads: { "https://github.com/acme/web.git": "" } });

    const counts = await runAutoDeployPass(io);

    expect(triggered).toEqual([]);
    expect(counts).toMatchObject({ skipped: 1, triggered: 0, failed: 0 });
  });

  it("keeps one unreachable repository from stopping the others", async () => {
    const { io, triggered } = fakeIo({
      candidates: [
        candidate({ serviceId: "svc-broken", repoUrl: "https://github.com/acme/gone.git" }),
        candidate({ serviceId: "svc-ok", repoUrl: "https://github.com/acme/web.git" }),
      ],
      heads: {
        "https://github.com/acme/gone.git": new Error("repository not found"),
        "https://github.com/acme/web.git": OTHER_SHA,
      },
    });

    const counts = await runAutoDeployPass(io);

    expect(triggered).toEqual([{ serviceId: "svc-ok", sha: OTHER_SHA }]);
    expect(counts).toMatchObject({ checked: 2, triggered: 1, failed: 1 });
  });

  it("treats a Deployment already in progress as a skip and retries later", async () => {
    const claimed = new Set<string>();
    const first = fakeIo({
      claimed,
      triggerError: new ApiError(409, "deployment_in_progress", "Deployment in progress."),
    });

    const blocked = await runAutoDeployPass(first.io);

    expect(blocked).toMatchObject({ skipped: 1, failed: 0, triggered: 0 });
    // The claim is released, so the next pass sees the same commit as new.
    expect(first.released).toEqual(["svc-1"]);

    const second = fakeIo({ claimed });
    const retried = await runAutoDeployPass(second.io);

    expect(retried).toMatchObject({ triggered: 1, failed: 0 });
    expect(second.triggered).toEqual([{ serviceId: "svc-1", sha: SHA }]);
  });

  it("counts an unexpected Deployment error as a failure", async () => {
    const { io } = fakeIo({ triggerError: new Error("database is down") });

    const counts = await runAutoDeployPass(io);

    expect(counts).toMatchObject({ failed: 1, triggered: 0 });
  });
});

describe("parseLsRemoteOutput", () => {
  it("returns the only SHA git prints for a branch", () => {
    expect(parseLsRemoteOutput(`${SHA}\trefs/heads/main\n`)).toBe(SHA);
  });

  it("returns an empty string for a missing branch", () => {
    expect(parseLsRemoteOutput("")).toBe("");
    expect(parseLsRemoteOutput("\n\n")).toBe("");
  });

  it("rejects anything that is not a full SHA", () => {
    expect(parseLsRemoteOutput("fatal: could not read from remote\n")).toBe("");
    expect(parseLsRemoteOutput("abc123\trefs/heads/main\n")).toBe("");
  });
});
