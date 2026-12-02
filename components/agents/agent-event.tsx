"use client";

import { useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  FileText,
  GitBranch,
  Sparkles,
  Terminal,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import type { AgentEvent } from "@/lib/ai-agent/types";
import { formatClock, stringOf, textOf } from "./status";

const markdownClass = [
  "text-[13.5px] leading-7 text-pretty text-ink-console",
  "[&_a]:text-accent [&_a]:underline [&_a]:underline-offset-2",
  "[&_blockquote]:my-3 [&_blockquote]:border-s-2 [&_blockquote]:border-[var(--color-border)] [&_blockquote]:ps-3 [&_blockquote]:text-ink-muted",
  "[&_code]:rounded [&_code]:bg-[var(--color-surface-raised)] [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[12px]",
  "[&_h1]:mt-4 [&_h1]:mb-2 [&_h1]:text-[16px] [&_h1]:font-semibold",
  "[&_h2]:mt-4 [&_h2]:mb-2 [&_h2]:text-[15px] [&_h2]:font-semibold",
  "[&_h3]:mt-3 [&_h3]:mb-1.5 [&_h3]:font-semibold",
  "[&_hr]:my-4 [&_hr]:border-[var(--color-border)]",
  "[&_li]:my-0.5 [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:ps-5",
  "[&_p]:my-2 [&_p:first-child]:mt-0 [&_p:last-child]:mb-0",
  "[&_pre]:my-2 [&_pre]:overflow-auto [&_pre]:rounded-xl [&_pre]:bg-[var(--color-console)] [&_pre]:p-3",
  "[&_pre_code]:bg-transparent [&_pre_code]:p-0",
  "[&_strong]:font-semibold [&_strong]:text-ink",
  "[&_table]:my-2 [&_table]:w-full [&_table]:border-collapse",
  "[&_td]:border [&_td]:border-[var(--color-border)] [&_td]:px-2 [&_td]:py-1",
  "[&_th]:border [&_th]:border-[var(--color-border)] [&_th]:bg-[var(--color-surface)] [&_th]:px-2 [&_th]:py-1 [&_th]:text-start",
  "[&_ul]:my-2 [&_ul]:list-disc [&_ul]:ps-5",
].join(" ");

export function AgentEventCard({ event }: { event: AgentEvent }) {
  const time = formatClock(event.at);
  switch (event.kind) {
    case "user_message":
      return (
        <div className="flex flex-col items-end gap-1">
          <div className="max-w-[85%] rounded-[18px] rounded-br-[6px] border border-[var(--color-border)] bg-[var(--color-surface-raised)] px-[16px] py-[10px]">
            <p className="m-0 whitespace-pre-wrap text-[13.5px] leading-6 text-ink-console">
              {textOf(event)}
            </p>
          </div>
          <span className="pr-1 text-[11px] text-ink-muted">{time}</span>
        </div>
      );

    case "message":
      return (
        <div className="flex gap-[12px]">
          <span className="mt-[2px] flex h-[26px] w-[26px] flex-none items-center justify-center rounded-full border border-[var(--color-border)] bg-[var(--color-surface)] text-accent">
            <Sparkles className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <div className={markdownClass}>
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{textOf(event)}</ReactMarkdown>
            </div>
            <span className="mt-1 block text-[11px] text-ink-muted">{time}</span>
          </div>
        </div>
      );

    case "reasoning":
      return <CollapsibleNote title="Penalaran" body={textOf(event)} icon={Sparkles} />;

    case "command":
      return <CommandCard event={event} />;

    case "file_change":
      return <FileChangeCard event={event} />;

    case "tool":
      return <ToolCard event={event} />;

    case "error":
      return (
        <div className="flex items-start gap-[10px] rounded-card border border-[rgba(255,120,120,0.28)] bg-[rgba(255,80,80,0.07)] px-[14px] py-[10px] text-[13px] text-[var(--color-danger,#ff9aa2)]">
          <AlertTriangle
            className="mt-[2px] h-4 w-4 flex-none"
            strokeWidth={1.7}
            aria-hidden="true"
          />
          <p className="m-0 whitespace-pre-wrap leading-6">{stringOf(event.data.message)}</p>
        </div>
      );

    case "workspace":
      return <WorkspaceNote event={event} />;

    case "usage":
      return (
        <div className="flex flex-wrap items-center gap-x-[14px] gap-y-1 text-[11.5px] text-ink-muted">
          <span className="tabular-nums">
            {numberOf(event.data.inputTokens)} input · {numberOf(event.data.outputTokens)} output
            token
          </span>
          <span>{time}</span>
        </div>
      );

    case "turn":
      return (
        <div className="flex items-center gap-[10px] py-1 text-[11px] uppercase tracking-[0.08em] text-ink-muted">
          <span className="h-px flex-1 bg-[var(--color-border)]" aria-hidden="true" />
          {event.data.status === "completed"
            ? "Turn selesai"
            : event.data.status === "interrupted"
              ? "Turn dihentikan"
              : "Turn gagal"}
          <span className="h-px flex-1 bg-[var(--color-border)]" aria-hidden="true" />
        </div>
      );

    case "status":
      return null;

    case "session":
      return null;

    case "notice":
      return (
        <CollapsibleNote
          title="Peringatan Codex"
          body={stringOf(event.data.message)}
          icon={AlertTriangle}
        />
      );

    case "system":
      return (
        <CollapsibleNote
          title="Event sistem"
          body={stringOf(event.data.raw ?? event.data)}
          icon={Terminal}
        />
      );

    default:
      return <CollapsibleNote title={event.kind} body={stringOf(event.data)} icon={Terminal} />;
  }
}

function CommandCard({ event }: { event: AgentEvent }) {
  const command = stringOf(event.data.command);
  const output = stringOf(event.data.output);
  const exitCode = event.data.exitCode;
  const status = stringOf(event.data.status);
  const running = status === "in_progress";
  const failed = typeof exitCode === "number" && exitCode !== 0;

  return (
    <div className="overflow-hidden rounded-card border border-[var(--color-border)] bg-[var(--color-surface)]">
      <div className="flex items-center gap-[8px] border-b border-[var(--color-border)] px-[12px] py-[8px]">
        <Terminal
          className="h-3.5 w-3.5 flex-none text-ink-muted"
          strokeWidth={1.6}
          aria-hidden="true"
        />
        <code className="min-w-0 flex-1 truncate font-mono text-[12px] text-ink-console">
          {command}
        </code>
        <span
          className={[
            "flex-none rounded-full px-[7px] py-[1px] text-[10.5px] font-medium",
            running
              ? "bg-[rgba(120,180,255,0.12)] text-[#9cc4ff]"
              : failed
                ? "bg-[rgba(255,100,100,0.12)] text-[#ff9aa2]"
                : "bg-[rgba(120,220,160,0.12)] text-[#8ee0b0]",
          ].join(" ")}
        >
          {running ? "berjalan" : failed ? `exit ${exitCode}` : "selesai"}
        </span>
      </div>
      {output ? (
        <pre className="m-0 max-h-[320px] overflow-auto whitespace-pre-wrap break-words bg-[var(--color-console)] px-[12px] py-[10px] font-mono text-[11.5px] leading-5 text-ink-muted">
          {output}
        </pre>
      ) : null}
    </div>
  );
}

function FileChangeCard({ event }: { event: AgentEvent }) {
  const changes = Array.isArray(event.data.changes) ? event.data.changes : [];
  return (
    <div className="rounded-card border border-[var(--color-border)] bg-[var(--color-surface)] px-[14px] py-[10px]">
      <div className="mb-[6px] flex items-center gap-[7px] text-[12px] font-medium text-ink-console">
        <FileText className="h-3.5 w-3.5 text-ink-muted" strokeWidth={1.6} aria-hidden="true" />
        Perubahan file
      </div>
      {changes.length === 0 ? (
        <p className="m-0 text-[12px] text-ink-muted">Tidak ada detail file.</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-[3px] p-0">
          {changes.map((change, index) => {
            const entry = change as Record<string, unknown>;
            return (
              <li key={index} className="flex items-center gap-[8px] font-mono text-[12px]">
                <span className="w-[52px] flex-none text-[10.5px] uppercase tracking-[0.06em] text-ink-muted">
                  {stringOf(entry.kind) || "ubah"}
                </span>
                <span className="min-w-0 truncate text-ink-console">{stringOf(entry.path)}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function ToolCard({ event }: { event: AgentEvent }) {
  const server = stringOf(event.data.server);
  const tool = stringOf(event.data.tool);
  const result = stringOf(event.data.result);
  return (
    <div className="rounded-card border border-[var(--color-border)] bg-[var(--color-surface)] px-[14px] py-[10px]">
      <div className="flex items-center gap-[7px] text-[12px] font-medium text-ink-console">
        <Wrench className="h-3.5 w-3.5 text-ink-muted" strokeWidth={1.6} aria-hidden="true" />
        {server ? `${server} · ` : ""}
        {tool || "tool"}
      </div>
      {result ? (
        <pre className="m-0 mt-[6px] max-h-[240px] overflow-auto whitespace-pre-wrap break-words font-mono text-[11.5px] leading-5 text-ink-muted">
          {result}
        </pre>
      ) : null}
    </div>
  );
}

function WorkspaceNote({ event }: { event: AgentEvent }) {
  const status = stringOf(event.data.status);
  if (status === "ready") {
    return (
      <div className="flex flex-wrap items-center gap-[8px] text-[12px] text-ink-muted">
        <GitBranch className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
        <span>Worktree siap</span>
        <code className="rounded bg-[var(--color-surface)] px-[6px] py-[1px] font-mono text-[11px] text-ink-console">
          {stringOf(event.data.branch)}
        </code>
        <span>dari {stringOf(event.data.baseRef)}</span>
      </div>
    );
  }
  if (status === "failed") {
    return (
      <div className="flex items-start gap-[8px] text-[12px] text-[#ff9aa2]">
        <AlertTriangle
          className="mt-[2px] h-3.5 w-3.5 flex-none"
          strokeWidth={1.7}
          aria-hidden="true"
        />
        <span>Workspace gagal disiapkan: {stringOf(event.data.error)}</span>
      </div>
    );
  }
  return (
    <div className="flex items-center gap-[8px] text-[12px] text-ink-muted">
      <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
      Menyiapkan worktree…
    </div>
  );
}

function CollapsibleNote({
  title,
  body,
  icon: Icon,
}: {
  title: string;
  body: string;
  icon: LucideIcon;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-card border border-[var(--color-border)] bg-[var(--color-surface)]">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex w-full cursor-pointer items-center gap-[8px] border-0 bg-transparent px-[12px] py-[8px] text-left text-[12px] text-ink-muted"
        aria-expanded={open}
      >
        <Icon className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
        <span className="flex-1">{title}</span>
        <ChevronDown
          className={`h-3.5 w-3.5 transition-transform ${open ? "rotate-180" : ""}`}
          strokeWidth={1.6}
          aria-hidden="true"
        />
      </button>
      {open ? (
        <pre className="m-0 max-h-[280px] overflow-auto whitespace-pre-wrap break-words border-t border-[var(--color-border)] px-[12px] py-[10px] font-mono text-[11.5px] leading-5 text-ink-muted">
          {body}
        </pre>
      ) : null}
    </div>
  );
}

function numberOf(value: unknown): string {
  return typeof value === "number" ? value.toLocaleString("id-ID") : "0";
}
