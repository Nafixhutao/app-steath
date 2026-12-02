import type { AgentSessionStatus, AgentEvent } from "@/lib/ai-agent/types";

export const statusMeta: Record<
  AgentSessionStatus,
  { label: string; tone: "neutral" | "brand" | "positive" | "negative" | "warning" }
> = {
  provisioning: { label: "Menyiapkan", tone: "warning" },
  idle: { label: "Siap", tone: "positive" },
  working: { label: "Bekerja", tone: "brand" },
  failed: { label: "Gagal", tone: "negative" },
  interrupted: { label: "Dihentikan", tone: "warning" },
  stopped: { label: "Berhenti", tone: "neutral" },
};

export function formatClock(value: number): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toISOString().slice(11, 16);
}

export function shortRepo(url: string): string {
  return url
    .replace(/^https:\/\//, "")
    .replace(/\.git$/, "")
    .split("/")
    .slice(-2)
    .join("/");
}

export function isWorkingStatus(status: AgentSessionStatus | null | undefined): boolean {
  return status === "working" || status === "provisioning";
}

/** Text of a `message`, `reasoning`, or `user_message` event. */
export function textOf(event: AgentEvent): string {
  const value = event.data.text;
  return typeof value === "string" ? value : "";
}

export function stringOf(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === null || value === undefined) return "";
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}
