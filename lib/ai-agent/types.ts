export type AgentSessionStatus =
  "provisioning" | "idle" | "working" | "failed" | "stopped" | "interrupted";

export type AgentWorkspace = {
  path: string;
  mirror: string;
  branch: string;
  baseSha: string;
  baseRef: string;
  repoUrl: string;
};

export type AgentSession = {
  id: string;
  organizationId: string;
  userId: string;
  title: string;
  repoUrl: string;
  baseRef: string;
  branch: string;
  model: string | null;
  status: AgentSessionStatus;
  workspace: AgentWorkspace | null;
  codexThreadId: string | null;
  lastError: string | null;
  createdAt: number;
  updatedAt: number;
  lastSeq: number;
};

export type AgentDiff = {
  patch: string;
  files: string[];
  stat: string;
  branch: string;
  baseSha: string;
  truncated: boolean;
};

export type AgentRuntimeInfo = {
  service: string;
  codexVersion: string;
  activeSessions: number;
  maxSessions: number;
};

/** One normalized frame from the Rust runtime. */
export type AgentEvent = {
  seq: number;
  kind: string;
  data: Record<string, unknown>;
  at: number;
};
