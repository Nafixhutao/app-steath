"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  ArrowUp,
  ArrowUpRight,
  Bot,
  Check,
  CircleAlert,
  Loader2,
  MessagesSquare,
  MessageSquarePlus,
  OctagonX,
  Plus,
  ShieldCheck,
  Square,
  Trash2,
  Wrench,
} from "lucide-react";
import {
  archiveAssistantConversation,
  createAssistantConversation,
  getAssistantConversation,
  getAssistantStatus,
  listAssistantConversations,
  type AssistantStatus,
} from "@/lib/admin/assistant-client";
import type {
  AssistantContext,
  AssistantConversation,
  AssistantToolOutput,
  AssistantUIMessage,
} from "@/lib/platform/assistant/types";

/**
 * The chat surface. The agent loop runs in Rust and every data read happens on
 * the server, so this component only renders parts the stream produced and posts
 * the transcript back on the next turn. It holds no platform data of its own.
 */

const SUGGESTIONS = [
  "Which deployments failed in the last 24 hours?",
  "Are there open incidents right now?",
  "How are CPU, memory, database and Redis doing?",
  "Any urgent security findings?",
];

function formatTokens(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(value % 1_000_000 === 0 ? 0 : 1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(value % 1_000 === 0 ? 0 : 1)}k`;
  return value.toLocaleString("en-US");
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return "The assistant request failed.";
}

type ToolPartView = {
  type: string;
  toolCallId: string;
  state: string;
  input?: unknown;
  output?: unknown;
  errorText?: string;
};

function asToolPart(part: AssistantUIMessage["parts"][number]): ToolPartView | null {
  if (!part.type.startsWith("tool-")) return null;
  return part as unknown as ToolPartView;
}

function toolName(part: ToolPartView): string {
  return part.type.slice("tool-".length);
}

function toolOutput(part: ToolPartView): AssistantToolOutput | null {
  const output = part.output;
  if (!output || typeof output !== "object") return null;
  return output as AssistantToolOutput;
}

function prettyJson(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function ToolTrace({ part }: { part: ToolPartView }) {
  const output = toolOutput(part);
  const name = toolName(part);
  const running = part.state === "input-streaming" || part.state === "input-available";
  const failed = part.state === "output-error" || output?.ok === false;

  return (
    <details className="group rounded-md border border-[var(--projects-border)] bg-[#121014] open:bg-[#141217]">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-2.5 py-2 text-[12.5px] marker:hidden">
        <span
          aria-hidden="true"
          className={
            failed
              ? "flex size-4 shrink-0 items-center justify-center rounded-full bg-[#2a1416] text-[#f87171]"
              : "flex size-4 shrink-0 items-center justify-center rounded-full bg-[#141f18] text-[#4ade80]"
          }
        >
          {running ? (
            <Loader2 size={11} className="animate-spin" />
          ) : failed ? (
            <OctagonX size={10} strokeWidth={2.6} />
          ) : (
            <Check size={10} strokeWidth={3} />
          )}
        </span>
        <Wrench size={12} className="shrink-0 text-[var(--projects-muted)]" aria-hidden="true" />
        <code className="shrink-0 font-mono text-[11.5px] text-[var(--projects-text)]">{name}</code>
        <span className="min-w-0 flex-1 truncate text-[var(--projects-muted)]">
          {output?.summary ?? (running ? "Running…" : "No summary")}
        </span>
        {output?.href ? (
          <Link
            href={output.href}
            className="hidden shrink-0 items-center gap-0.5 text-[11.5px] text-[#7aa2ff] hover:underline sm:inline-flex"
          >
            Open
            <ArrowUpRight size={11} aria-hidden="true" />
          </Link>
        ) : null}
        {output?.ms != null ? (
          <span className="hidden shrink-0 tabular-nums text-[11px] text-[var(--projects-muted)] sm:inline">
            {output.ms} ms
          </span>
        ) : null}
      </summary>
      <div className="space-y-2 border-t border-[var(--projects-border)] px-2.5 py-2">
        <div>
          <p className="m-0 text-[11px] font-medium uppercase tracking-wide text-[var(--projects-muted)]">
            Input
          </p>
          <pre className="m-0 mt-1 max-h-32 overflow-auto whitespace-pre-wrap break-words font-mono text-[11.5px] leading-5 text-[var(--projects-text)]">
            {prettyJson(part.input ?? {})}
          </pre>
        </div>
        {part.state === "output-error" ? (
          <p className="m-0 text-[12px] text-[#f87171]">{part.errorText ?? "The tool failed."}</p>
        ) : null}
        {output?.text ? (
          <div>
            <p className="m-0 text-[11px] font-medium uppercase tracking-wide text-[var(--projects-muted)]">
              Result the model read{output.truncated ? " (truncated)" : ""}
            </p>
            <pre className="m-0 mt-1 max-h-64 overflow-auto whitespace-pre-wrap break-words font-mono text-[11.5px] leading-5 text-[#c7cbd1]">
              {output.text}
            </pre>
          </div>
        ) : null}
        {output?.href ? (
          <Link
            href={output.href}
            className="inline-flex items-center gap-1 text-[11.5px] text-[#7aa2ff] hover:underline"
          >
            Open {output.href}
            <ArrowUpRight size={11} aria-hidden="true" />
          </Link>
        ) : null}
      </div>
    </details>
  );
}

const markdownClass =
  "text-[13.5px] leading-6 text-[var(--projects-text)] [&_a]:text-[#7aa2ff] [&_a]:underline [&_a]:underline-offset-2 [&_blockquote]:my-2 [&_blockquote]:border-l-2 [&_blockquote]:border-[var(--projects-border-hover)] [&_blockquote]:pl-3 [&_blockquote]:text-[var(--projects-muted)] [&_code]:rounded [&_code]:bg-[#1d2024] [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[12px] [&_h1]:mb-2 [&_h1]:mt-3 [&_h1]:text-[16px] [&_h1]:font-semibold [&_h2]:mb-2 [&_h2]:mt-3 [&_h2]:text-[15px] [&_h2]:font-semibold [&_h3]:mb-1.5 [&_h3]:mt-3 [&_h3]:text-[14px] [&_h3]:font-semibold [&_hr]:my-3 [&_hr]:border-[var(--projects-border)] [&_li]:my-0.5 [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:my-2 [&_p:first-child]:mt-0 [&_p:last-child]:mb-0 [&_pre]:my-2 [&_pre]:overflow-auto [&_pre]:rounded-md [&_pre]:bg-[#0e1013] [&_pre]:p-3 [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_strong]:font-semibold [&_strong]:text-white [&_table]:my-2 [&_table]:w-full [&_table]:border-collapse [&_td]:border [&_td]:border-[var(--projects-border)] [&_td]:px-2 [&_td]:py-1 [&_th]:border [&_th]:border-[var(--projects-border)] [&_th]:bg-[#1a1d21] [&_th]:px-2 [&_th]:py-1 [&_th]:text-left [&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-5";

function AssistantText({ text }: { text: string }) {
  return (
    <div className={markdownClass}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children }) =>
            href?.startsWith("/") ? (
              <Link href={href}>{children}</Link>
            ) : (
              <a href={href} target="_blank" rel="noreferrer noopener">
                {children}
              </a>
            ),
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}

function ContextMeter({
  context,
  modelWindow,
}: {
  context?: AssistantContext;
  modelWindow: number | undefined;
}) {
  const window = context?.window ?? modelWindow;
  if (!window) return null;

  const prompt = context?.prompt ?? 0;
  const percent = Math.min(100, (prompt / window) * 100);
  const tone = percent > 85 ? "bg-[#f87171]" : percent > 60 ? "bg-[#fbbf24]" : "bg-[#3c87ff]";

  return (
    <div className="min-w-[190px]">
      <div className="flex items-baseline justify-between gap-3 text-[11.5px] leading-4">
        <span className="font-medium text-[var(--projects-text)]">Context</span>
        <span className="tabular-nums text-[var(--projects-muted)]">
          {context
            ? `${formatTokens(prompt)} / ${formatTokens(window)}`
            : `${formatTokens(window)} window`}
        </span>
      </div>
      <div
        role="progressbar"
        aria-label="Context window used by the last request"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(percent)}
        className="mt-1 h-1.5 overflow-hidden rounded-full bg-[var(--projects-border)]"
      >
        <div className={`h-full rounded-full ${tone}`} style={{ width: `${percent}%` }} />
      </div>
      {context ? (
        <p className="m-0 mt-1 text-[11px] leading-4 text-[var(--projects-muted)]">
          {context.estimated ? "Estimated" : "Reported"} · {context.completion} out
          {context.dropped > 0
            ? ` · ${context.dropped} older message${context.dropped === 1 ? "" : "s"} trimmed`
            : ""}
        </p>
      ) : null}
    </div>
  );
}

function ChatSession({
  conversation,
  initialMessages,
  model,
  models,
  onTurnEnd,
}: {
  conversation: AssistantConversation;
  initialMessages: AssistantUIMessage[];
  model: string;
  models: AssistantStatus["models"];
  onTurnEnd: () => void;
}) {
  const [input, setInput] = useState("");
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const transport = useMemo(
    () =>
      new DefaultChatTransport<AssistantUIMessage>({
        api: "/api/admin/assistant",
        prepareSendMessagesRequest: ({ messages }) => ({
          body: { id: conversation.id, messages, model },
        }),
      }),
    [conversation.id, model],
  );

  const { messages, sendMessage, status, stop, error, clearError } = useChat<AssistantUIMessage>({
    id: conversation.id,
    messages: initialMessages,
    transport,
    onFinish: () => onTurnEnd(),
  });

  const busy = status === "submitted" || status === "streaming";

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [messages]);

  const submit = useCallback(
    (text: string) => {
      const value = text.trim();
      if (!value || busy) return;
      if (error) clearError();
      setInput("");
      void sendMessage({ text: value });
    },
    [busy, error, clearError, sendMessage],
  );

  const lastAssistant = [...messages].reverse().find((message) => message.role === "assistant");
  const context = lastAssistant?.metadata?.context;
  const modelWindow = models.find((entry) => entry.id === model)?.contextWindow;

  return (
    <div className="flex min-h-[560px] flex-col overflow-hidden rounded-lg border border-[var(--projects-border)] bg-[var(--projects-card-bg)] lg:h-[calc(100dvh-11rem)]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--projects-border)] px-3 py-2.5 sm:px-4">
        <div className="flex min-w-0 items-center gap-2">
          <Bot size={15} className="shrink-0 text-[#7aa2ff]" aria-hidden="true" />
          <span className="truncate text-[13px] font-medium text-[var(--projects-text)]">
            {conversation.title}
          </span>
        </div>
        <ContextMeter context={context} modelWindow={modelWindow} />
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto px-3 py-4 sm:px-4">
        {messages.length === 0 ? (
          <div className="mx-auto flex max-w-xl flex-col items-start gap-3 py-6">
            <p className="m-0 text-[13.5px] leading-6 text-[var(--projects-muted)]">
              Ask about the platform as it is right now. Every answer is built from read-only
              queries, so nothing here can deploy, restart, or delete anything.
            </p>
            <div className="grid w-full gap-2 sm:grid-cols-2">
              {SUGGESTIONS.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  onClick={() => submit(suggestion)}
                  className="rounded-md border border-[var(--projects-border)] bg-[#15181b] px-3 py-2 text-left text-[12.5px] leading-5 text-[var(--projects-text)] transition-colors hover:border-[var(--projects-border-hover)] hover:bg-[#191d21]"
                >
                  {suggestion}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {messages.map((message) => (
          <div key={message.id} className="space-y-2">
            <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-[var(--projects-muted)]">
              {message.role === "user" ? (
                "You"
              ) : (
                <>
                  <Bot size={11} aria-hidden="true" />
                  Assistant
                  {message.metadata?.model ? (
                    <span className="normal-case tracking-normal text-[#6f7680]">
                      · {message.metadata.model}
                    </span>
                  ) : null}
                </>
              )}
            </div>

            {message.role === "user" ? (
              <div className="whitespace-pre-wrap rounded-lg border border-[var(--projects-border)] bg-[#191d21] px-3 py-2 text-[13.5px] leading-6 text-[var(--projects-text)]">
                {message.parts
                  .filter((part) => part.type === "text")
                  .map((part) => (part as { text: string }).text)
                  .join("\n")}
              </div>
            ) : (
              <div className="space-y-2">
                {message.parts.map((part, index) => {
                  if (part.type === "text") {
                    const text = (part as { text: string }).text;
                    return text ? <AssistantText key={`text-${index}`} text={text} /> : null;
                  }
                  const tool = asToolPart(part);
                  if (tool) return <ToolTrace key={tool.toolCallId} part={tool} />;
                  return null;
                })}
              </div>
            )}
          </div>
        ))}

        {status === "submitted" ? (
          <div className="flex items-center gap-2 text-[12.5px] text-[var(--projects-muted)]">
            <Loader2 size={13} className="animate-spin" aria-hidden="true" />
            Reading platform data…
          </div>
        ) : null}

        {error ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-md border border-[#4a2024] bg-[#221114] px-3 py-2 text-[12.5px] leading-5 text-[#fca5a5]"
          >
            <CircleAlert size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span className="flex-1">{errorMessage(error)}</span>
            <button type="button" onClick={clearError} className="shrink-0 underline">
              Dismiss
            </button>
          </div>
        ) : null}

        <div ref={bottomRef} />
      </div>

      <form
        className="border-t border-[var(--projects-border)] p-2.5 sm:p-3"
        onSubmit={(event) => {
          event.preventDefault();
          submit(input);
        }}
      >
        <div className="flex items-end gap-2 rounded-lg border border-[var(--projects-border)] bg-[#121014] p-2 focus-within:border-[var(--projects-border-hover)]">
          <textarea
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                submit(input);
              }
            }}
            rows={1}
            placeholder="Ask about deployments, incidents, errors, abuse reports…"
            aria-label="Message the console assistant"
            className="max-h-40 min-h-[38px] flex-1 resize-none bg-transparent px-1.5 py-2 text-[13.5px] leading-6 text-[var(--projects-text)] outline-none placeholder:text-[var(--projects-muted)]"
            disabled={busy}
          />
          {busy ? (
            <button
              type="button"
              onClick={stop}
              className="flex size-9 shrink-0 items-center justify-center rounded-md border border-[var(--projects-border)] text-[var(--projects-text)] hover:bg-[#1c2024]"
              aria-label="Stop the answer"
            >
              <Square size={13} strokeWidth={2.5} />
            </button>
          ) : (
            <button
              type="submit"
              disabled={!input.trim()}
              className="flex size-9 shrink-0 items-center justify-center rounded-md bg-[#056dff] text-white transition-opacity disabled:cursor-not-allowed disabled:opacity-40"
              aria-label="Send message"
            >
              <ArrowUp size={16} strokeWidth={2.5} />
            </button>
          )}
        </div>
        <p className="m-0 mt-1.5 px-1 text-[11px] leading-4 text-[var(--projects-muted)]">
          Read-only. Enter sends, Shift+Enter adds a line. Tool output is redacted before it leaves
          the server.
        </p>
      </form>
    </div>
  );
}

export function AssistantChat() {
  const [status, setStatus] = useState<AssistantStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [conversations, setConversations] = useState<AssistantConversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [detail, setDetail] = useState<{ messages: AssistantUIMessage[] } | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [creating, setCreating] = useState(false);
  const [model, setModel] = useState("");

  const refreshConversations = useCallback(async () => {
    try {
      const result = await listAssistantConversations();
      setConversations(result.conversations);
    } catch {
      // The chat itself still works; the list refreshes on the next visit.
    }
  }, []);

  const openConversation = useCallback(async (id: string) => {
    setActiveId(id);
    setDetail(null);
    setLoadingDetail(true);
    try {
      const conversation = await getAssistantConversation(id);
      setDetail({ messages: conversation.messages });
      if (conversation.model) setModel(conversation.model);
    } catch (error) {
      setLoadError(errorMessage(error));
      setActiveId(null);
    } finally {
      setLoadingDetail(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        const [nextStatus, list] = await Promise.all([
          getAssistantStatus(),
          listAssistantConversations().catch(() => ({ conversations: [] })),
        ]);
        if (cancelled) return;

        setStatus(nextStatus);
        setModel((current) => current || nextStatus.defaultModel || "");
        setConversations(list.conversations);
        if (list.conversations[0]) {
          void openConversation(list.conversations[0].id);
        }
      } catch (error) {
        if (!cancelled) setLoadError(errorMessage(error));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [openConversation]);

  const startConversation = useCallback(async () => {
    setCreating(true);
    setLoadError(null);
    try {
      const conversation = await createAssistantConversation(model || null);
      setConversations((current) => [conversation, ...current]);
      await openConversation(conversation.id);
    } catch (error) {
      setLoadError(errorMessage(error));
    } finally {
      setCreating(false);
    }
  }, [model, openConversation]);

  const archive = useCallback(
    async (id: string) => {
      try {
        await archiveAssistantConversation(id);
        setConversations((current) => current.filter((conversation) => conversation.id !== id));
        if (activeId === id) {
          setActiveId(null);
          setDetail(null);
        }
      } catch (error) {
        setLoadError(errorMessage(error));
      }
    },
    [activeId],
  );

  const active = conversations.find((conversation) => conversation.id === activeId) ?? null;
  // The header selection wins: opening a conversation seeds `model` from the
  // conversation, so a manual switch must not be overridden by the stored value.
  const activeModel = model || status?.models[0]?.id || "";
  const window = status?.models.find((entry) => entry.id === activeModel)?.contextWindow;
  const spent = status?.usage ? status.usage.promptTokens + status.usage.completionTokens : 0;
  const budget = status?.usage?.budgetTokens ?? 0;
  const budgetPercent = budget > 0 ? Math.min(100, (spent / budget) * 100) : 0;

  if (loading) {
    return (
      <div className="mx-auto flex w-full max-w-[1440px] items-center gap-2 px-4 py-10 text-[13px] text-[var(--projects-muted)] sm:px-6 lg:px-7">
        <Loader2 size={14} className="animate-spin" aria-hidden="true" />
        Loading the assistant…
      </div>
    );
  }

  if (!status?.enabled) {
    return (
      <section className="mx-auto w-full max-w-[1440px] px-4 pt-4 sm:px-6 sm:pt-5 lg:px-7">
        <div className="rounded-lg border border-[var(--projects-border)] bg-[var(--projects-card-bg)] p-6">
          <h1 className="m-0 text-[22px] font-semibold leading-8 text-[var(--projects-text)]">
            Console Assistant
          </h1>
          <p className="m-0 mt-2 max-w-2xl text-[13.5px] leading-6 text-[var(--projects-muted)]">
            The assistant is not enabled on this instance. Set{" "}
            <code className="rounded bg-[#1d2024] px-1 py-0.5 font-mono text-[12px]">
              ADMIN_ASSISTANT_ENABLED=true
            </code>{" "}
            together with{" "}
            <code className="rounded bg-[#1d2024] px-1 py-0.5 font-mono text-[12px]">
              ADMIN_ASSISTANT_AGENT_URL
            </code>{" "}
            and{" "}
            <code className="rounded bg-[#1d2024] px-1 py-0.5 font-mono text-[12px]">
              ADMIN_ASSISTANT_INTERNAL_SECRET
            </code>
            , then restart the Control Plane and the assistant container.
          </p>
          {loadError ? <p className="m-0 mt-3 text-[12.5px] text-[#fca5a5]">{loadError}</p> : null}
        </div>
      </section>
    );
  }

  return (
    <section className="mx-auto flex w-full max-w-[1440px] flex-col gap-4 px-4 pt-4 pb-10 sm:px-6 sm:pt-5 lg:px-7">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="m-0 text-[26px] font-semibold leading-8 tracking-[-0.03em] text-[var(--projects-text)] sm:text-[30px] sm:leading-9">
              Console Assistant
            </h1>
            <span className="inline-flex items-center gap-1 rounded-full border border-[#2c4a3c] bg-[#142019] px-2 py-0.5 text-[11px] font-medium text-[#4ade80]">
              <ShieldCheck size={11} aria-hidden="true" />
              Read-only
            </span>
          </div>
          <p className="m-0 mt-1.5 max-w-2xl text-[13.5px] leading-6 text-[var(--projects-muted)]">
            Ask about deployments, incidents, errors, abuse reports, scan findings, accounts, and
            infrastructure. Answers cite the admin page where you can verify them.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="sr-only" htmlFor="assistant-model">
            Model
          </label>
          <select
            id="assistant-model"
            value={activeModel}
            onChange={(event) => setModel(event.target.value)}
            className="h-9 max-w-[240px] rounded-md border border-[var(--projects-border)] bg-[#121014] px-2 text-[12.5px] text-[var(--projects-text)] outline-none focus:border-[var(--projects-border-hover)]"
          >
            {status.models.length === 0 ? (
              <option value={model}>{model || "No model"}</option>
            ) : null}
            {status.models.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.id} · {formatTokens(entry.contextWindow)} ctx
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={startConversation}
            disabled={creating}
            className="inline-flex h-9 items-center gap-1.5 rounded-md bg-[#056dff] px-3 text-[12.5px] font-medium text-white transition-opacity disabled:opacity-50"
          >
            {creating ? (
              <Loader2 size={13} className="animate-spin" />
            ) : (
              <Plus size={14} strokeWidth={2.5} />
            )}
            New chat
          </button>
        </div>
      </header>

      {loadError ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-md border border-[#4a2024] bg-[#221114] px-3 py-2 text-[12.5px] leading-5 text-[#fca5a5]"
        >
          <CircleAlert size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span className="flex-1">{loadError}</span>
        </div>
      ) : null}

      <div className="grid min-w-0 gap-4 lg:grid-cols-[248px_minmax(0,1fr)]">
        <aside className="flex min-w-0 flex-col gap-3">
          <div className="flex flex-col gap-1">
            <p className="m-0 px-1 pb-1 text-[11px] font-medium uppercase tracking-wide text-[var(--projects-muted)]">
              Conversations
            </p>
            <div className="flex gap-1.5 overflow-x-auto pb-1 lg:max-h-[46vh] lg:flex-col lg:overflow-y-auto lg:overflow-x-hidden lg:pb-0">
              {conversations.length === 0 ? (
                <p className="m-0 px-1 py-2 text-[12.5px] leading-5 text-[var(--projects-muted)]">
                  No conversations yet.
                </p>
              ) : null}
              {conversations.map((conversation) => {
                const selected = conversation.id === activeId;
                return (
                  <div
                    key={conversation.id}
                    className={`group flex shrink-0 items-center gap-1 rounded-md border px-2 py-1.5 transition-colors lg:w-full ${
                      selected
                        ? "border-[var(--projects-border-hover)] bg-[#1b1f24]"
                        : "border-transparent hover:bg-[#171a1e]"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => void openConversation(conversation.id)}
                      className="flex min-w-0 flex-1 items-center gap-2 text-left"
                      aria-current={selected ? "page" : undefined}
                    >
                      <MessagesSquare
                        size={12}
                        className="shrink-0 text-[var(--projects-muted)]"
                        aria-hidden="true"
                      />
                      <span className="min-w-0 flex-1 truncate text-[12.5px] text-[var(--projects-text)]">
                        {conversation.title}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void archive(conversation.id)}
                      className="shrink-0 rounded p-1 text-[var(--projects-muted)] opacity-0 transition-opacity hover:text-[#f87171] focus-visible:opacity-100 group-hover:opacity-100"
                      aria-label={`Archive ${conversation.title}`}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="rounded-lg border border-[var(--projects-border)] bg-[var(--projects-card-bg)] p-3">
            <p className="m-0 text-[11px] font-medium uppercase tracking-wide text-[var(--projects-muted)]">
              Daily budget
            </p>
            <p className="m-0 mt-1 text-[13px] tabular-nums text-[var(--projects-text)]">
              {formatTokens(spent)} / {budget > 0 ? formatTokens(budget) : "unlimited"}
            </p>
            <div
              role="progressbar"
              aria-label="Daily assistant token budget used"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(budgetPercent)}
              className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[var(--projects-border)]"
            >
              <div
                className={budgetPercent > 85 ? "h-full bg-[#f87171]" : "h-full bg-[#3c87ff]"}
                style={{ width: `${budgetPercent}%` }}
              />
            </div>
            <p className="m-0 mt-1.5 text-[11px] leading-4 text-[var(--projects-muted)]">
              {status.usage?.requests ?? 0} request{(status.usage?.requests ?? 0) === 1 ? "" : "s"}{" "}
              today · resets 00:00 UTC
            </p>
          </div>

          <div className="hidden rounded-lg border border-[var(--projects-border)] bg-[var(--projects-card-bg)] p-3 lg:block">
            <p className="m-0 text-[11px] font-medium uppercase tracking-wide text-[var(--projects-muted)]">
              Context window
            </p>
            <p className="m-0 mt-1 text-[13px] tabular-nums text-[var(--projects-text)]">
              {window ? `${formatTokens(window)} tokens` : "Unknown"}
            </p>
            <p className="m-0 mt-1 text-[11px] leading-4 text-[var(--projects-muted)]">
              Read from the provider catalog. Older turns are trimmed when a request would exceed
              it, newest first kept.
            </p>
          </div>
        </aside>

        {active && detail ? (
          <ChatSession
            key={active.id}
            conversation={active}
            initialMessages={detail.messages}
            model={activeModel}
            models={status.models}
            onTurnEnd={() => void refreshConversations()}
          />
        ) : (
          <div className="flex min-h-[420px] flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-[var(--projects-border)] bg-[var(--projects-card-bg)] px-6 py-12 text-center">
            {loadingDetail ? (
              <Loader2
                size={18}
                className="animate-spin text-[var(--projects-muted)]"
                aria-hidden="true"
              />
            ) : (
              <>
                <MessageSquarePlus
                  size={22}
                  className="text-[var(--projects-muted)]"
                  aria-hidden="true"
                />
                <p className="m-0 max-w-sm text-[13.5px] leading-6 text-[var(--projects-muted)]">
                  Start a conversation. The assistant reads the same data the admin pages do, one
                  read-only tool call at a time.
                </p>
                <button
                  type="button"
                  onClick={startConversation}
                  disabled={creating}
                  className="inline-flex h-9 items-center gap-1.5 rounded-md bg-[#056dff] px-3 text-[12.5px] font-medium text-white disabled:opacity-50"
                >
                  {creating ? (
                    <Loader2 size={13} className="animate-spin" />
                  ) : (
                    <ArrowUpRight size={14} strokeWidth={2.5} />
                  )}
                  New conversation
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
