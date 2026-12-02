"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Bot,
  ChevronRight,
  GitBranch,
  Loader2,
  Plus,
  Send,
  Square,
  Trash2,
} from "lucide-react";
import { useActiveOrganization } from "@/lib/auth-client";
import {
  createAgentSession,
  deleteAgentSession,
  getAgentDiff,
  getAgentSession,
  getAgentStatus,
  interruptAgentSession,
  listAgentSessions,
  sendAgentPrompt,
  streamAgentEvents,
  type AgentStatus,
} from "@/lib/ai-agent-client";
import type { AgentDiff, AgentEvent, AgentSession, AgentSessionStatus } from "@/lib/ai-agent/types";
import { AgentEventCard } from "@/components/agents/agent-event";
import { DiffView } from "@/components/agents/diff-view";
import { NewSessionDialog, type NewSessionInput } from "@/components/agents/new-session-dialog";
import { formatClock, isWorkingStatus, shortRepo, statusMeta } from "@/components/agents/status";
import { Spinner } from "@/components/ui/loader";

type Tab = "chat" | "changes";

export default function AiAgentPage() {
  const { data: organization } = useActiveOrganization();
  const organizationId = organization?.id;

  const [status, setStatus] = useState<AgentStatus | null>(null);
  const [sessions, setSessions] = useState<AgentSession[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [session, setSession] = useState<AgentSession | null>(null);
  const [events, setEvents] = useState<AgentEvent[]>([]);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [prompt, setPrompt] = useState("");
  const [sending, setSending] = useState(false);
  const [composerError, setComposerError] = useState<string | null>(null);

  const [tab, setTab] = useState<Tab>("chat");
  const [diff, setDiff] = useState<AgentDiff | null>(null);
  const [diffLoading, setDiffLoading] = useState(false);
  const [diffError, setDiffError] = useState<string | null>(null);

  const threadRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);

  const refreshSessions = useCallback(async () => {
    const next = await listAgentSessions();
    setSessions(next);
    return next;
  }, []);

  useEffect(() => {
    if (!organizationId) return;
    let cancelled = false;
    void Promise.all([getAgentStatus(), listAgentSessions()])
      .then(([agentStatus, list]) => {
        if (cancelled) return;
        setStatus(agentStatus);
        setSessions(list);
        setActiveId((current) => current ?? list[0]?.id ?? null);
        if (list[0]) setSession((current) => current ?? list[0]);
      })
      .catch((cause) => {
        if (!cancelled) setError(messageOf(cause));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [organizationId]);

  const loadDiff = useCallback(async (sessionId: string) => {
    setDiffLoading(true);
    setDiffError(null);
    try {
      setDiff(await getAgentDiff(sessionId));
    } catch (cause) {
      setDiffError(messageOf(cause));
    } finally {
      setDiffLoading(false);
    }
  }, []);

  const loadDiffFor = useCallback(
    (sessionId: string) => {
      void loadDiff(sessionId);
    },
    [loadDiff],
  );

  // Selecting a session hydrates its metadata; the stream effect below follows
  // the cursor. The caller clears the previous transcript first, so the first
  // frame of the new session never renders beside the old one.
  useEffect(() => {
    if (!activeId) return;
    let cancelled = false;
    getAgentSession(activeId)
      .then((next) => {
        if (!cancelled) setSession(next);
      })
      .catch((cause) => {
        if (!cancelled) setStreamError(messageOf(cause));
      });
    return () => {
      cancelled = true;
    };
  }, [activeId]);

  const selectSession = (sessionId: string) => {
    if (sessionId === activeId) return;
    setEvents([]);
    setDiff(null);
    setDiffError(null);
    setStreamError(null);
    setTab("chat");
    setActiveId(sessionId);
  };

  // NDJSON follows the session until the tab closes. A reconnect asks for
  // everything after the last sequence it rendered.
  useEffect(() => {
    if (!activeId) return;
    const controller = new AbortController();
    let cancelled = false;
    let after = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const onEvent = (event: AgentEvent) => {
      after = Math.max(after, event.seq);
      setEvents((previous) => {
        if (previous.some((item) => item.seq === event.seq)) return previous;
        return [...previous, event].sort((left, right) => left.seq - right.seq);
      });
      if (event.kind === "status") {
        const nextStatus = event.data.status;
        if (typeof nextStatus === "string") {
          setSession((current) =>
            current ? { ...current, status: nextStatus as AgentSessionStatus } : current,
          );
          setSessions((current) =>
            current.map((item) =>
              item.id === activeId ? { ...item, status: nextStatus as AgentSessionStatus } : item,
            ),
          );
        }
      }
      if (event.kind === "session") {
        const threadId = event.data.codexThreadId;
        if (typeof threadId === "string") {
          setSession((current) => (current ? { ...current, codexThreadId: threadId } : current));
        }
      }
      if (event.kind === "turn") {
        void refreshSessions().catch(() => undefined);
        void loadDiffFor(activeId);
      }
    };

    const connect = async () => {
      if (cancelled) return;
      try {
        await streamAgentEvents({
          sessionId: activeId,
          after,
          signal: controller.signal,
          onEvent,
          onOpen: () => {
            if (!cancelled) setStreamError(null);
          },
        });
      } catch (cause) {
        if (!cancelled && !controller.signal.aborted) {
          setStreamError(messageOf(cause));
        }
      }
      if (!cancelled) {
        timer = setTimeout(() => void connect(), 1500);
      }
    };

    void connect();
    return () => {
      cancelled = true;
      controller.abort();
      if (timer) clearTimeout(timer);
    };
    // `loadDiffFor` reads the current active id through its argument.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, refreshSessions]);

  useEffect(() => {
    const node = threadRef.current;
    if (!node || !stickToBottom.current) return;
    node.scrollTop = node.scrollHeight;
  }, [events]);

  const createSession = async (input: NewSessionInput) => {
    setCreating(true);
    setCreateError(null);
    try {
      const created = await createAgentSession(input);
      await refreshSessions();
      setSessions((current) => [created, ...current.filter((item) => item.id !== created.id)]);
      selectSession(created.id);
      setSession(created);
      setDialogOpen(false);
    } catch (cause) {
      setCreateError(messageOf(cause));
    } finally {
      setCreating(false);
    }
  };

  const submitPrompt = async () => {
    if (!session || sending) return;
    const text = prompt.trim();
    if (!text) return;
    if (isWorkingStatus(session.status)) {
      setComposerError("Tunggu turn ini selesai atau hentikan dulu.");
      return;
    }
    setComposerError(null);
    setSending(true);
    setPrompt("");
    try {
      await sendAgentPrompt(session.id, text);
      setSession((current) => (current ? { ...current, status: "working" } : current));
      setSessions((current) =>
        current.map((item) => (item.id === session.id ? { ...item, status: "working" } : item)),
      );
    } catch (cause) {
      setPrompt(text);
      setComposerError(messageOf(cause));
    } finally {
      setSending(false);
    }
  };

  const stopTurn = async () => {
    if (!session) return;
    setComposerError(null);
    try {
      await interruptAgentSession(session.id);
      setSession((current) => (current ? { ...current, status: "interrupted" } : current));
    } catch (cause) {
      setComposerError(messageOf(cause));
    }
  };

  const removeSession = async (target: AgentSession) => {
    if (!window.confirm(`Hapus sesi "${target.title}"? Worktree akan dilepas dari node.`)) return;
    try {
      await deleteAgentSession(target.id);
      const next = sessions.filter((item) => item.id !== target.id);
      setSessions(next);
      if (activeId === target.id) {
        const nextSession = next[0] ?? null;
        setSession(nextSession);
        if (nextSession) {
          selectSession(nextSession.id);
        } else {
          setEvents([]);
          setDiff(null);
          setDiffError(null);
          setStreamError(null);
          setActiveId(null);
        }
      }
    } catch (cause) {
      setError(messageOf(cause));
    }
  };

  const onCreateClick = () => {
    setCreateError(null);
    setDialogOpen(true);
  };

  if (!organizationId) {
    return (
      <div className="flex h-full items-center justify-center px-[24px]">
        <Spinner label="Memuat Organization" showLabel />
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-console text-ink-console">
      <header className="flex flex-none flex-wrap items-center gap-[12px] border-b border-[var(--color-border)] px-[24px] py-[14px] [@media(max-width:640px)]:px-[16px]">
        <div className="flex min-w-0 items-center gap-[10px]">
          <span className="flex h-[32px] w-[32px] flex-none items-center justify-center rounded-control border border-[var(--color-border)] bg-[var(--color-surface)] text-accent">
            <Bot className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h1 className="m-0 truncate text-[15px] font-medium text-ink">AI Agent</h1>
            <p className="m-0 truncate text-[12px] text-ink-muted">
              Codex berjalan di worktree terisolasi, bukan di komputer Anda.
            </p>
          </div>
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-[8px]">
          {status?.info ? (
            <span className="hidden items-center gap-[6px] rounded-full border border-[var(--color-border)] bg-[var(--color-surface)] px-[10px] py-[4px] text-[11.5px] text-ink-muted sm:inline-flex">
              <span className="h-[6px] w-[6px] rounded-full bg-accent" aria-hidden="true" />
              {status.info.codexVersion || "Codex"} · {status.info.activeSessions}/
              {status.info.maxSessions} sesi
            </span>
          ) : null}
          <button
            type="button"
            onClick={onCreateClick}
            className="inline-flex h-[34px] items-center gap-[7px] rounded-control border-0 bg-[var(--color-accent)] px-[13px] text-[13px] font-medium text-[#07130d] transition-colors hover:bg-[var(--color-accent-hover)]"
          >
            <Plus className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
            Sesi baru
          </button>
        </div>
      </header>

      {status && !status.enabled ? (
        <SetupNotice />
      ) : (
        <div className="flex min-h-0 flex-1 [@media(max-width:880px)]:flex-col">
          <aside className="flex w-[288px] flex-none flex-col border-r border-[var(--color-border)] bg-[var(--color-surface)]/40 [@media(max-width:880px)]:h-[220px] [@media(max-width:880px)]:w-full [@media(max-width:880px)]:border-b [@media(max-width:880px)]:border-r-0">
            <div className="flex flex-none items-center justify-between px-[14px] py-[10px]">
              <span className="text-[11px] font-medium uppercase tracking-[0.08em] text-ink-muted">
                Sesi
              </span>
              <span className="text-[11px] tabular-nums text-ink-muted">{sessions.length}</span>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-[8px] pb-[12px]">
              {loading ? (
                <div className="flex items-center justify-center py-[32px]">
                  <Spinner label="Memuat sesi" />
                </div>
              ) : sessions.length === 0 ? (
                <div className="px-[10px] py-[24px] text-center">
                  <p className="m-0 text-[12.5px] text-ink-muted">Belum ada sesi.</p>
                  <button
                    type="button"
                    onClick={onCreateClick}
                    className="mt-[8px] inline-flex h-[30px] items-center gap-[6px] rounded-control border border-[var(--color-border)] bg-[var(--color-surface)] px-[10px] text-[12px] text-ink-console"
                  >
                    <Plus className="h-3.5 w-3.5" strokeWidth={1.7} aria-hidden="true" />
                    Mulai sesi
                  </button>
                </div>
              ) : (
                sessions.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => selectSession(item.id)}
                    className={[
                      "mb-[3px] flex w-full cursor-pointer flex-col gap-[3px] rounded-control border-0 px-[10px] py-[8px] text-left transition-colors",
                      item.id === activeId
                        ? "bg-[var(--color-surface-raised)] text-ink"
                        : "bg-transparent text-ink-muted hover:bg-[rgba(255,255,255,0.04)] hover:text-ink-console",
                    ].join(" ")}
                  >
                    <span className="flex items-center gap-[7px]">
                      <span
                        className={`h-[6px] w-[6px] flex-none rounded-full ${dotFor(item.status)}`}
                        aria-hidden="true"
                      />
                      <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium">
                        {item.title}
                      </span>
                      <span className="flex-none text-[10.5px] tabular-nums text-ink-muted">
                        {formatClock(item.updatedAt)}
                      </span>
                    </span>
                    <span className="truncate pl-[13px] font-mono text-[10.5px] text-ink-muted">
                      {shortRepo(item.repoUrl)}
                    </span>
                  </button>
                ))
              )}
            </div>
            {error ? (
              <p className="m-0 border-t border-[var(--color-border)] px-[14px] py-[8px] text-[11.5px] text-[#ff9aa2]">
                {error}
              </p>
            ) : null}
          </aside>

          <main className="flex min-h-0 min-w-0 flex-1 flex-col">
            {!session ? (
              <div className="flex flex-1 items-center justify-center px-[24px]">
                <div className="max-w-[420px] text-center">
                  <span className="mx-auto mb-[14px] flex h-[44px] w-[44px] items-center justify-center rounded-full border border-[var(--color-border)] bg-[var(--color-surface)] text-accent">
                    <Bot className="h-5 w-5" strokeWidth={1.5} aria-hidden="true" />
                  </span>
                  <h2 className="m-0 text-[15px] font-medium text-ink">Belum ada sesi aktif</h2>
                  <p className="mt-[6px] text-[13px] leading-6 text-ink-muted">
                    Mulai sesi untuk membuka worktree Git dan menjalankan Codex di dalamnya.
                  </p>
                  <button
                    type="button"
                    onClick={onCreateClick}
                    className="mt-[14px] inline-flex h-[34px] items-center gap-[7px] rounded-control border-0 bg-[var(--color-accent)] px-[13px] text-[13px] font-medium text-[#07130d]"
                  >
                    <Plus className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                    Sesi baru
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="flex flex-none flex-wrap items-center gap-[10px] border-b border-[var(--color-border)] px-[18px] py-[10px]">
                  <div className="min-w-0">
                    <div className="flex items-center gap-[7px]">
                      <h2 className="m-0 truncate text-[13.5px] font-medium text-ink">
                        {session.title}
                      </h2>
                      <StatusBadge status={session.status} />
                    </div>
                    <p className="m-0 mt-[2px] flex items-center gap-[6px] truncate font-mono text-[11px] text-ink-muted">
                      <GitBranch className="h-3 w-3" strokeWidth={1.6} aria-hidden="true" />
                      {session.branch}
                      <span className="text-[var(--color-border)]">·</span>
                      {shortRepo(session.repoUrl)}
                    </p>
                  </div>

                  <div className="ml-auto flex items-center gap-[6px]">
                    <div className="flex items-center rounded-control border border-[var(--color-border)] bg-[var(--color-surface)] p-[2px]">
                      <TabButton active={tab === "chat"} onClick={() => setTab("chat")}>
                        Chat
                      </TabButton>
                      <TabButton
                        active={tab === "changes"}
                        onClick={() => {
                          setTab("changes");
                          if (!diff && !diffLoading) void loadDiff(session.id);
                        }}
                      >
                        Perubahan
                        {diff && diff.files.length > 0 ? (
                          <span className="ml-[5px] rounded-full bg-[var(--color-accent)] px-[5px] text-[10px] text-[#07130d]">
                            {diff.files.length}
                          </span>
                        ) : null}
                      </TabButton>
                    </div>
                    <button
                      type="button"
                      onClick={() => void removeSession(session)}
                      className="inline-flex h-[28px] w-[28px] items-center justify-center rounded-control border border-[var(--color-border)] bg-[var(--color-surface)] text-ink-muted transition-colors hover:text-[#ff9aa2]"
                      aria-label="Hapus sesi"
                      title="Hapus sesi"
                    >
                      <Trash2 className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {tab === "changes" ? (
                  <DiffView
                    diff={diff}
                    loading={diffLoading}
                    error={diffError}
                    onRefresh={() => void loadDiff(session.id)}
                  />
                ) : (
                  <>
                    <div
                      ref={threadRef}
                      onScroll={(event) => {
                        const node = event.currentTarget;
                        stickToBottom.current =
                          node.scrollHeight - node.scrollTop - node.clientHeight < 80;
                      }}
                      className="min-h-0 flex-1 overflow-y-auto px-[18px] py-[18px] [@media(max-width:640px)]:px-[12px]"
                    >
                      <div className="mx-auto flex w-full max-w-[860px] flex-col gap-[14px]">
                        {events.length === 0 && session.status === "provisioning" ? (
                          <div className="flex items-center justify-center gap-[10px] py-[40px] text-[13px] text-ink-muted">
                            <Loader2
                              className="h-4 w-4 animate-spin"
                              strokeWidth={1.7}
                              aria-hidden="true"
                            />
                            Menyiapkan worktree untuk {shortRepo(session.repoUrl)}…
                          </div>
                        ) : events.length === 0 ? (
                          <div className="py-[40px] text-center">
                            <p className="m-0 text-[13.5px] text-ink-console">
                              Worktree siap. Mulai dengan menjelaskan perubahan yang Anda inginkan.
                            </p>
                            <p className="mt-[4px] text-[12px] text-ink-muted">
                              Agent melihat kode di branch{" "}
                              <code className="font-mono">{session.branch}</code>.
                            </p>
                          </div>
                        ) : (
                          events.map((event) => <AgentEventCard key={event.seq} event={event} />)
                        )}
                        {streamStatusLine(session.status, streamError)}
                      </div>
                    </div>

                    <div className="flex-none border-t border-[var(--color-border)] bg-[var(--color-console)] px-[18px] py-[12px] [@media(max-width:640px)]:px-[12px]">
                      <div className="mx-auto w-full max-w-[860px]">
                        {composerError ? (
                          <p className="mb-[8px] flex items-center gap-[6px] text-[12px] text-[#ff9aa2]">
                            <AlertTriangle
                              className="h-3.5 w-3.5"
                              strokeWidth={1.7}
                              aria-hidden="true"
                            />
                            {composerError}
                          </p>
                        ) : null}
                        <div className="flex items-end gap-[8px] rounded-[16px] border border-[var(--color-border)] bg-[var(--color-surface)] px-[12px] py-[10px] focus-within:border-[var(--color-accent)]">
                          <textarea
                            value={prompt}
                            onChange={(event) => setPrompt(event.target.value)}
                            onKeyDown={(event) => {
                              if (event.key === "Enter" && !event.shiftKey) {
                                event.preventDefault();
                                void submitPrompt();
                              }
                            }}
                            rows={2}
                            disabled={isWorkingStatus(session.status) || sending}
                            placeholder={
                              isWorkingStatus(session.status)
                                ? "Agent sedang bekerja…"
                                : "Jelaskan perubahan yang Anda inginkan. Enter untuk kirim, Shift+Enter baris baru."
                            }
                            className="max-h-[220px] min-h-[42px] w-full resize-none border-0 bg-transparent text-[13.5px] leading-6 text-ink-console outline-none placeholder:text-ink-muted disabled:opacity-60"
                          />
                          {isWorkingStatus(session.status) ? (
                            <button
                              type="button"
                              onClick={() => void stopTurn()}
                              className="inline-flex h-[34px] flex-none items-center gap-[6px] rounded-control border border-[var(--color-border)] bg-[var(--color-surface-raised)] px-[11px] text-[12.5px] text-ink-console"
                            >
                              <Square
                                className="h-3.5 w-3.5 fill-current"
                                strokeWidth={0}
                                aria-hidden="true"
                              />
                              Hentikan
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => void submitPrompt()}
                              disabled={
                                !prompt.trim() || sending || session.status === "provisioning"
                              }
                              className="inline-flex h-[34px] flex-none items-center gap-[6px] rounded-control border-0 bg-[var(--color-accent)] px-[12px] text-[12.5px] font-medium text-[#07130d] disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              {sending ? (
                                <Loader2
                                  className="h-3.5 w-3.5 animate-spin"
                                  strokeWidth={2}
                                  aria-hidden="true"
                                />
                              ) : (
                                <Send className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                              )}
                              Kirim
                            </button>
                          )}
                        </div>
                        <p className="m-0 mt-[6px] text-[11px] text-ink-muted">
                          Codex dapat mengedit file dan menjalankan perintah di dalam worktree.
                          Tinjau tab Perubahan sebelum menggabungkan.
                        </p>
                      </div>
                    </div>
                  </>
                )}
              </>
            )}
          </main>
        </div>
      )}

      {dialogOpen ? (
        <NewSessionDialog
          onClose={() => setDialogOpen(false)}
          onCreate={(input) => void createSession(input)}
          busy={creating}
          error={createError}
        />
      ) : null}
    </div>
  );
}

function TabButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        "flex h-[24px] items-center rounded-[6px] border-0 px-[9px] text-[11.5px] font-medium transition-colors",
        active
          ? "bg-[var(--color-surface-raised)] text-ink"
          : "bg-transparent text-ink-muted hover:text-ink-console",
      ].join(" ")}
    >
      {children}
    </button>
  );
}

function StatusBadge({ status }: { status: AgentSessionStatus }) {
  const meta = statusMeta[status];
  const tone =
    meta.tone === "positive"
      ? "bg-[rgba(90,220,140,0.12)] text-[#8ee0b0]"
      : meta.tone === "brand"
        ? "bg-[rgba(120,180,255,0.12)] text-[#9cc4ff]"
        : meta.tone === "negative"
          ? "bg-[rgba(255,100,100,0.12)] text-[#ff9aa2]"
          : meta.tone === "warning"
            ? "bg-[rgba(255,200,90,0.12)] text-[#f0c674]"
            : "bg-[rgba(255,255,255,0.06)] text-ink-muted";
  return (
    <span
      className={`inline-flex flex-none items-center gap-[5px] rounded-full px-[7px] py-[1px] text-[10.5px] font-medium ${tone}`}
    >
      <span className="h-[5px] w-[5px] rounded-full bg-current" aria-hidden="true" />
      {meta.label}
    </span>
  );
}

function dotFor(status: AgentSessionStatus): string {
  if (status === "working") return "bg-[#9cc4ff]";
  if (status === "idle") return "bg-accent";
  if (status === "failed") return "bg-[#ff9aa2]";
  if (status === "provisioning" || status === "interrupted") return "bg-[#f0c674]";
  return "bg-[#4a514a]";
}

function streamStatusLine(status: AgentSessionStatus, streamError: string | null) {
  if (streamError) {
    return (
      <div className="flex items-center gap-[6px] py-[4px] text-[11.5px] text-[#ff9aa2]">
        <AlertTriangle className="h-3.5 w-3.5" strokeWidth={1.7} aria-hidden="true" />
        Stream terputus: {streamError}. Mencoba menyambung ulang…
      </div>
    );
  }
  if (status === "working") {
    return (
      <div className="flex items-center gap-[8px] py-[4px] text-[12px] text-ink-muted">
        <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.7} aria-hidden="true" />
        Codex sedang bekerja…
      </div>
    );
  }
  return null;
}

function SetupNotice() {
  return (
    <div className="flex flex-1 items-center justify-center px-[24px]">
      <div className="max-w-[480px] rounded-card border border-[var(--color-border)] bg-[var(--color-surface)] px-[24px] py-[22px]">
        <div className="flex items-center gap-[8px] text-[13.5px] font-medium text-ink">
          <AlertTriangle className="h-4 w-4 text-[#f0c674]" strokeWidth={1.7} aria-hidden="true" />
          AI Agent runtime belum aktif
        </div>
        <p className="mb-0 mt-[8px] text-[13px] leading-6 text-ink-muted">
          Halaman ini siap, tetapi service Rust <code className="font-mono">agent-runtime</code>{" "}
          belum dikonfigurasi. Isi <code className="font-mono">AI_AGENT_RUNTIME_URL</code> dan{" "}
          <code className="font-mono">AI_AGENT_RUNTIME_SECRET</code>, lalu jalankan service
          tersebut.
        </p>
        <a
          href="/dashboard"
          className="mt-[14px] inline-flex h-[32px] items-center gap-[6px] rounded-control border border-[var(--color-border)] px-[11px] text-[12.5px] text-ink-console no-underline"
        >
          Kembali ke dashboard
          <ChevronRight className="h-3.5 w-3.5" strokeWidth={1.7} aria-hidden="true" />
        </a>
      </div>
    </div>
  );
}

function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : "Terjadi kesalahan.";
}
