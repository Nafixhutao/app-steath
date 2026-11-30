"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { Brain, Sparkle } from "@phosphor-icons/react";
import { AIChat, type AIChatData } from "@/components/ai-chat";
import { Button } from "@/components/ui/action-button";
import type { ComposerAttachment } from "@/components/ui/agent-composer";
import type { ThreadMessage } from "@/components/ui/chat-thread";
import type { Conversation } from "@/components/ui/conversation-list";
import { EmptyState } from "@/components/ui/empty-state";
import { Spinner, Thinking } from "@/components/ui/loader";
import { ModelPicker, type PickerModel } from "@/components/ui/model-picker";
import { ResponseFeedback } from "@/components/ui/response-feedback";
import { SourceList, type Source } from "@/components/ui/source-list";
import { ToolCallBlock, type ToolCall, type ToolCallStatus } from "@/components/ui/tool-call-block";
import {
  createAssistantConversation,
  getAssistantConversation,
  getAssistantStatus,
  listAssistantConversations,
  type AssistantStatus,
} from "@/lib/admin/assistant-client";
import type {
  AssistantContext,
  AssistantConversation,
  AssistantRunStatus,
  AssistantToolOutput,
  AssistantUIMessage,
} from "@/lib/platform/assistant/types";

/**
 * The Console Assistant screen. The model loop, provider credential, and tool
 * calls live in the Rust `ai-chat` service; the Control Plane owns the admin
 * session, persistence, and the signed tool endpoint. This component only
 * renders the transcript the stream produced and posts it back on the next
 * turn, so it holds no platform data of its own.
 */

const STARTERS = [
  {
    id: "failing-now",
    title: "What is failing right now?",
    hint: "Failed jobs, deployments and open incidents",
    prompt: "What is failing on the platform right now?",
  },
  {
    id: "last-day",
    title: "Summarize the last 24 hours",
    hint: "Deployments, errors and operations",
    prompt: "Summarize what happened on the platform in the last 24 hours.",
  },
  {
    id: "infrastructure",
    title: "Check infrastructure health",
    hint: "CPU, memory, PostgreSQL and Redis",
    prompt: "How are CPU, memory, database and Redis doing?",
  },
  {
    id: "deployments",
    title: "Review recent deployments",
    hint: "Status, services and failures",
    prompt: "Which deployments ran recently, and did any of them fail?",
  },
];

const FOLLOW_UPS = [
  { id: "more-detail", title: "More detail", prompt: "Give me more detail on the last answer." },
  { id: "what-next", title: "What should I check next?", prompt: "What should I check next?" },
];

/** A source is the admin page that shows the same data, not the tool's summary. */
const SOURCE_TITLES: Record<string, string> = {
  "/admin": "Platform overview",
  "/admin/runs": "Agent runs",
  "/admin/errors": "Errors",
  "/admin/incidents": "Incidents",
  "/admin/abuse-reports": "Abuse reports",
  "/admin/findings": "Scan findings",
  "/admin/users": "Users",
  "/admin/infrastructure": "Infrastructure",
  "/admin/status": "Status page",
  "/admin/logs": "Logs",
};

function sourceTitle(href: string, fallback: string): string {
  const path = href.split(/[?#]/)[0];
  return SOURCE_TITLES[path] ?? fallback.replaceAll("_", " ");
}

/** SourceList reads `url` as a real URL; keep the relative admin path out of it. */
function sourceUrl(href: string): string {
  if (href.startsWith("/") && typeof window !== "undefined") {
    return `${window.location.origin}${href}`;
  }
  return href;
}

/** TuffUI's markdown surface, expressed with its own theme tokens. */
const markdownClass =
  "text-[0.9375rem] leading-7 text-pretty [&_a]:text-brand [&_a]:underline [&_a]:underline-offset-2 [&_blockquote]:my-3 [&_blockquote]:border-s-2 [&_blockquote]:border-border [&_blockquote]:ps-3 [&_blockquote]:text-muted-foreground [&_code]:rounded [&_code]:bg-surface-inset [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[0.8125rem] [&_h1]:mt-4 [&_h1]:mb-2 [&_h1]:text-[1.0625rem] [&_h1]:font-semibold [&_h2]:mt-4 [&_h2]:mb-2 [&_h2]:text-[1rem] [&_h2]:font-semibold [&_h3]:mt-3 [&_h3]:mb-1.5 [&_h3]:font-semibold [&_hr]:my-4 [&_hr]:border-border [&_li]:my-0.5 [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:ps-5 [&_p]:my-2 [&_p:first-child]:mt-0 [&_p:last-child]:mb-0 [&_pre]:my-2 [&_pre]:overflow-auto [&_pre]:rounded-xl [&_pre]:bg-surface-inset [&_pre]:p-3 [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_strong]:font-semibold [&_strong]:text-foreground [&_table]:my-2 [&_table]:w-full [&_table]:border-collapse [&_td]:border [&_td]:border-border [&_td]:px-2 [&_td]:py-1 [&_th]:border [&_th]:border-border [&_th]:bg-surface-raised [&_th]:px-2 [&_th]:py-1 [&_th]:text-start [&_ul]:my-2 [&_ul]:list-disc [&_ul]:ps-5";

type Part = {
  type: string;
  text?: string;
  url?: string;
  mediaType?: string;
  filename?: string;
  toolCallId?: string;
  state?: string;
  input?: unknown;
  output?: unknown;
  errorText?: string;
};

type ToolPart = Part & { type: `tool-${string}`; toolCallId: string };

function partsOf(message: AssistantUIMessage): Part[] {
  return (message.parts ?? []) as unknown as Part[];
}

function textOf(message: AssistantUIMessage): string {
  return partsOf(message)
    .filter((part) => part.type === "text" && typeof part.text === "string")
    .map((part) => part.text as string)
    .join("\n")
    .trim();
}

function imagesOf(message: AssistantUIMessage): Array<Part & { url: string }> {
  return partsOf(message).filter(
    (part): part is Part & { url: string } =>
      part.type === "file" && typeof part.url === "string" && part.url.startsWith("data:image/"),
  );
}

function reasoningOf(message: AssistantUIMessage): string {
  return partsOf(message)
    .filter((part) => part.type === "reasoning" && typeof part.text === "string")
    .map((part) => part.text as string)
    .join("\n")
    .trim();
}

function asToolPart(part: Part): ToolPart | null {
  if (!part.type.startsWith("tool-") || !part.toolCallId) return null;
  return part as ToolPart;
}

function toolOutput(part: ToolPart): AssistantToolOutput | null {
  const output = part.output;
  if (!output || typeof output !== "object") return null;
  return output as AssistantToolOutput;
}

function toolName(part: ToolPart): string {
  return part.type.slice("tool-".length);
}

function toolArgs(part: ToolPart): Record<string, unknown> {
  const input = part.input;
  if (!input || typeof input !== "object" || Array.isArray(input)) return {};
  return input as Record<string, unknown>;
}

function toolStatus(part: ToolPart): ToolCallStatus {
  if (part.state === "output-error") return "error";
  if (part.state === "output-available") {
    const output = toolOutput(part);
    return output && output.ok === false ? "error" : "success";
  }
  return "running";
}

function toToolCall(part: ToolPart): ToolCall {
  const output = toolOutput(part);
  return {
    id: part.toolCallId,
    name: toolName(part),
    args: toolArgs(part),
    status: toolStatus(part),
    ...(output?.ms !== undefined ? { durationMs: output.ms } : {}),
    ...(output?.text || output?.summary ? { result: output.text ?? output.summary } : {}),
    ...(output?.error || part.errorText ? { error: output?.error ?? part.errorText } : {}),
  };
}

/** The admin pages behind the tools become the answer's sources. */
function sourcesOf(message: AssistantUIMessage): Source[] {
  const seen = new Set<string>();
  const sources: Source[] = [];

  for (const part of partsOf(message)) {
    const tool = asToolPart(part);
    if (!tool) continue;
    const output = toolOutput(tool);
    if (!output?.href || seen.has(output.href)) continue;
    seen.add(output.href);
    sources.push({
      id: tool.toolCallId,
      title: sourceTitle(output.href, toolName(tool)),
      url: sourceUrl(output.href),
    });
  }

  return sources;
}

/**
 * While a turn streams, an unclosed `**`, `~~`, or backtick would render as raw
 * characters and then reflow when the closing marker arrives. Close the tail of
 * the partial markdown so the reader never sees the control characters.
 */
function settleTail(text: string): string {
  if ((text.match(/^```/gm) ?? []).length % 2 === 1) return `${text}\n\`\`\``;

  let settled = text;
  for (const marker of ["**", "~~", "`"]) {
    if ((settled.split(marker).length - 1) % 2 === 1) settled += marker;
  }
  return settled;
}

function AssistantText({ text, streaming }: { text: string; streaming: boolean }) {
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
        {streaming ? settleTail(text) : text}
      </ReactMarkdown>
    </div>
  );
}

/** The live phase, said in the same three words the whole run moves through. */
function runPhaseWord(status: AssistantRunStatus | null): string {
  if (status?.phase === "tool") return "Reading platform data";
  if (status?.phase === "composing") return "Writing the answer";
  return "Thinking";
}

/**
 * The run is still open. `Thinking` gives the three-dot wave from TuffUI and a
 * single word, so the reader always knows which phase the answer is in.
 */
function LiveStatus({ status }: { status: AssistantRunStatus | null }) {
  return <Thinking words={[runPhaseWord(status)]} className="py-1" />;
}

function ReasoningNote({ text, streaming }: { text: string; streaming: boolean }) {
  return (
    <details className="group rounded-2xl bg-foreground/[0.04] px-3.5 py-2.5 text-[0.8125rem] text-muted-foreground">
      <summary className="flex cursor-pointer list-none items-center gap-1.5 [&::-webkit-details-marker]:hidden">
        <Brain weight="fill" className="size-3.5" aria-hidden="true" />
        <span>{streaming ? "Reasoning…" : "Reasoning"}</span>
        <span className="ms-auto transition-transform duration-200 group-open:rotate-90">›</span>
      </summary>
      <p className="mt-2 whitespace-pre-wrap leading-6">{text}</p>
    </details>
  );
}

function AssistantTurn({
  message,
  streaming,
  runStatus,
}: {
  message: AssistantUIMessage;
  streaming: boolean;
  runStatus: AssistantRunStatus | null;
}) {
  const text = textOf(message);
  const reasoning = reasoningOf(message);
  const tools = partsOf(message)
    .map(asToolPart)
    .filter((part): part is ToolPart => part !== null);
  const sources = sourcesOf(message);
  const hasAnswer = text.length > 0;

  // The model's first token can take a while; an empty bubble reads as a
  // broken screen. The live phase stays visible until the turn finishes.
  if (!text && !reasoning && tools.length === 0) {
    return streaming ? <LiveStatus status={runStatus} /> : null;
  }

  return (
    <div className="flex w-full flex-col gap-3">
      {reasoning ? <ReasoningNote text={reasoning} streaming={streaming} /> : null}
      {tools.map((part) => (
        <ToolCallBlock key={part.toolCallId} data={toToolCall(part)} />
      ))}
      {text ? <AssistantText text={text} streaming={streaming} /> : null}
      {streaming ? <LiveStatus status={runStatus} /> : null}
      {sources.length > 0 && !streaming ? <SourceList data={{ sources }} /> : null}
      {!streaming && hasAnswer ? <ResponseFeedback /> : null}
    </div>
  );
}

function ErrorNote({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div
      role="alert"
      className="flex items-start gap-2.5 rounded-2xl bg-negative/10 py-2.5 ps-3.5 pe-2 text-[0.8125rem]"
    >
      <span className="mt-1 size-1.5 shrink-0 rounded-full bg-negative" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="font-medium text-negative">The assistant stopped.</p>
        <p className="mt-0.5 text-muted-foreground">{message}</p>
      </div>
      <Button onClick={onRetry} className="h-7 shrink-0 px-3 text-xs">
        Retry
      </Button>
    </div>
  );
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return "The request failed.";
}

function modelLabel(model: string): string {
  const tail = model.split("/").pop();
  return tail && tail.length > 0 ? tail : model;
}

/**
 * Context and capabilities come from the provider. Speed is measured from real
 * runs and price comes from a table of vendor list prices, because the gateway
 * reports neither. A model with no measurement keeps its column empty instead
 * of showing a zero that would read as "free and instant".
 */
function pickerModelsOf(models: AssistantStatus["models"], current: string): PickerModel[] {
  const provider = current.split("/")[0];
  return models
    .filter((entry) => entry.tools && entry.id.split("/")[0] === provider)
    .map((entry) => {
      const [head, ...rest] = entry.id.split("/");
      const capabilities: NonNullable<PickerModel["capabilities"]> = [];
      if (entry.tools) capabilities.push("tools");
      if (entry.vision) capabilities.push("vision");
      if (entry.reasoning) capabilities.push("reasoning");
      return {
        id: entry.id,
        name: rest.length > 0 ? rest.join("/") : entry.id,
        provider: rest.length > 0 ? head : "Provider",
        speed: entry.outputSpeed ?? 0,
        speedKnown: (entry.outputSpeed ?? 0) > 0,
        price: entry.price ?? { input: 0, output: 0 },
        priceKnown: Boolean(entry.price),
        context: entry.contextWindow,
        capabilities,
      };
    });
}

function contextOf(
  messages: AssistantUIMessage[],
  modelWindow: number,
  toolCount: number,
): AIChatData["context"] {
  const last = [...messages].reverse().find((message) => message.metadata?.context);
  const context: AssistantContext | undefined = last?.metadata?.context;
  const limit = context?.window ?? modelWindow;
  if (!context) return { limit, segments: [] };

  const overhead = Math.max(context.overhead, 0);
  const history = Math.max(context.prompt - overhead, 0);
  return {
    limit,
    segments: [
      {
        id: "system",
        label: "System & tools",
        tokens: overhead,
        ...(toolCount > 0 ? { detail: `${toolCount} tools` } : {}),
        pinned: true,
      },
      { id: "history", label: "History", tokens: history },
      ...(context.completion > 0
        ? [{ id: "response", label: "Response", tokens: context.completion }]
        : []),
    ],
  };
}

function usageOf(messages: AssistantUIMessage[]): { input: number; output: number } | undefined {
  let input = 0;
  let output = 0;
  let seen = false;
  for (const message of messages) {
    const context = message.metadata?.context;
    if (!context) continue;
    input += context.prompt;
    output += context.completion;
    seen = true;
  }
  return seen ? { input, output } : undefined;
}

function plainTranscript(messages: AssistantUIMessage[], userName: string, model: string): string {
  return messages
    .map((message) => {
      const who = message.role === "user" ? userName : model;
      return `${who}:\n${textOf(message)}`;
    })
    .join("\n\n");
}

function toConversations(conversations: AssistantConversation[]): Conversation[] {
  return conversations.map((conversation) => ({
    id: conversation.id,
    title: conversation.title,
    updatedAt: conversation.updatedAt,
  }));
}

type ChatScreenProps = {
  conversations: AssistantConversation[];
  activeId?: string;
  title: string;
  model: string;
  userName: string;
  messages: ThreadMessage[];
  busy: boolean;
  context: AIChatData["context"];
  usage?: { input: number; output: number };
  pickerModels: PickerModel[];
  onModelChange: (model: string) => void;
  onSend: (text: string, attachments?: ComposerAttachment[]) => void;
  onStop?: () => void;
  onNewChat: () => void;
  onSelectConversation: (conversation: Conversation) => void;
  onShare?: () => void;
};

function ChatScreen({
  conversations,
  activeId,
  title,
  model,
  userName,
  messages,
  busy,
  context,
  usage,
  pickerModels,
  onModelChange,
  onSend,
  onStop,
  onNewChat,
  onSelectConversation,
  onShare,
}: ChatScreenProps) {
  return (
    <AIChat
      data={{
        conversations: toConversations(conversations),
        activeId,
        title,
        model: modelLabel(model),
        messages,
        starters: STARTERS,
        followUps: FOLLOW_UPS,
        context,
        user: { name: userName },
      }}
      status={busy ? "streaming" : "idle"}
      modelPicker={
        pickerModels.length > 0 ? (
          <ModelPicker
            models={pickerModels}
            value={model}
            usage={usage}
            formatCost={() => "—"}
            onValueChange={onModelChange}
            side="top"
            className="min-w-0"
            labels={{
              summary: (m) =>
                [
                  m.name,
                  m.speedKnown ? `${m.speed} tok/s` : "speed measuring",
                  m.priceKnown ? `${m.input} / ${m.output} per 1M` : "price —",
                  `${m.context} ctx`,
                ].join(" · "),
              option: (m) =>
                [
                  m.name,
                  m.provider,
                  m.speedKnown ? `${m.speed} tokens per second` : "speed not measured yet",
                  ...(m.priceKnown
                    ? [`$${m.input} input, $${m.output} output per million tokens`]
                    : []),
                  `${m.context} context`,
                  ...m.capabilities,
                  ...(m.missing.length ? [`missing ${m.missing.join(", ")}`] : []),
                ].join(", "),
            }}
          />
        ) : undefined
      }
      onSend={onSend}
      onStop={onStop}
      onNewChat={onNewChat}
      onSelectConversation={onSelectConversation}
      onShare={onShare}
      locale="en-US"
      className="h-[calc(100dvh-3.5rem)] min-h-[560px]"
    />
  );
}

function ChatSession({
  conversation,
  initialMessages,
  model,
  modelWindow,
  toolCount,
  userName,
  pending,
  conversations,
  pickerModels,
  onModelChange,
  onPendingConsumed,
  onTurnEnd,
  onNewChat,
  onSelectConversation,
}: {
  conversation: AssistantConversation;
  initialMessages: AssistantUIMessage[];
  model: string;
  modelWindow: number;
  toolCount: number;
  userName: string;
  pending: string | null;
  conversations: AssistantConversation[];
  pickerModels: PickerModel[];
  onModelChange: (model: string) => void;
  onPendingConsumed: () => void;
  onTurnEnd: () => void;
  onNewChat: () => void;
  onSelectConversation: (conversation: Conversation) => void;
}) {
  // Switching the model only changes the next run; the stored transcript keeps
  // the model each turn was answered with.
  const [currentModel, setCurrentModel] = useState(model);
  const changeModel = useCallback(
    (next: string) => {
      setCurrentModel(next);
      onModelChange(next);
    },
    [onModelChange],
  );
  const activeWindow =
    pickerModels.find((entry) => entry.id === currentModel)?.context ?? modelWindow;

  const transport = useMemo(
    () =>
      new DefaultChatTransport<AssistantUIMessage>({
        api: "/api/admin/assistant",
        prepareSendMessagesRequest: ({ messages, body }) => ({
          body: {
            id: conversation.id,
            messages,
            model: typeof body?.model === "string" ? body.model : currentModel,
          },
        }),
      }),
    [conversation.id, currentModel],
  );

  const [runStatus, setRunStatus] = useState<AssistantRunStatus | null>(null);

  const { messages, sendMessage, regenerate, status, stop, error, clearError } =
    useChat<AssistantUIMessage>({
      id: conversation.id,
      messages: initialMessages,
      transport,
      onData: (part) => {
        if (part.type === "data-status") setRunStatus(part.data);
      },
      onFinish: () => {
        setRunStatus(null);
        onTurnEnd();
      },
    });

  const busy = status === "submitted" || status === "streaming";

  // A conversation is created before the first message, so the new turn can be
  // sent once without a second click.
  const sentPending = useRef(false);
  useEffect(() => {
    if (!pending || sentPending.current) return;
    sentPending.current = true;
    setRunStatus(null);
    void sendMessage({ text: pending });
    onPendingConsumed();
  }, [pending, sendMessage, onPendingConsumed]);

  const submit = useCallback(
    (text: string, attachments?: ComposerAttachment[]) => {
      const value = text.trim();
      if ((!value && !attachments?.length) || busy) return;
      if (error) clearError();
      setRunStatus(null);
      // A photo needs a model that can read it. The picker knows which ones
      // claim vision, so switch before the turn instead of failing after it.
      const hasVision = pickerModels.some(
        (entry) => entry.id === currentModel && entry.capabilities?.includes("vision"),
      );
      const fallback =
        attachments?.length && !hasVision
          ? pickerModels.find((entry) => entry.capabilities?.includes("vision"))?.id
          : undefined;
      if (fallback) changeModel(fallback);
      void sendMessage(
        {
          text: value,
          ...(attachments?.length
            ? {
                files: attachments.map((file) => ({
                  type: "file" as const,
                  mediaType: file.mediaType,
                  filename: file.name,
                  url: file.url,
                })),
              }
            : {}),
        },
        fallback ? { body: { model: fallback } } : undefined,
      );
    },
    [busy, error, clearError, sendMessage, pickerModels, currentModel, changeModel],
  );

  const retry = useCallback(() => {
    setRunStatus(null);
    clearError();
    void regenerate();
  }, [clearError, regenerate]);

  // Messages stored by the server carry their own time. A turn that is still
  // live has none yet, so it shares the moment this conversation was opened.
  const [openedAt] = useState(() => new Date().toISOString());
  const thread = useMemo(() => {
    const now = new Date().toISOString();
    const stamp = (message: AssistantUIMessage) => message.metadata?.createdAt ?? openedAt;

    const rows: ThreadMessage[] = messages.map((message, index) => {
      const streaming = status === "streaming" && index === messages.length - 1;
      if (message.role === "user") {
        const text = textOf(message);
        const images = imagesOf(message);
        return {
          id: message.id,
          role: "user",
          at: stamp(message),
          content:
            images.length > 0 ? (
              <div className="space-y-2">
                <div className="flex flex-wrap gap-2">
                  {images.map((image) => (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      key={image.url}
                      src={image.url}
                      alt={image.filename ?? "Attachment"}
                      className="max-h-52 rounded-xl object-contain"
                    />
                  ))}
                </div>
                {text && <p className="whitespace-pre-wrap">{text}</p>}
              </div>
            ) : (
              text
            ),
        };
      }
      return {
        id: message.id,
        role: "assistant",
        at: stamp(message),
        // The turn's own content is a block, so ChatThread's inline caret would
        // land on a line of its own; the composer already shows the live state.
        streaming: false,
        content: <AssistantTurn message={message} streaming={streaming} runStatus={runStatus} />,
      };
    });

    if (status === "submitted") {
      rows.push({
        id: "pending",
        role: "assistant",
        at: now,
        streaming: true,
        content: <LiveStatus status={runStatus} />,
      });
    }

    if (error) {
      rows.push({
        id: "error",
        role: "assistant",
        at: now,
        content: <ErrorNote message={errorMessage(error)} onRetry={retry} />,
      });
    }

    return rows;
  }, [messages, status, error, retry, openedAt, runStatus]);

  const share = useCallback(() => {
    const text = plainTranscript(messages, userName, currentModel);
    if (text) void navigator.clipboard.writeText(text);
  }, [messages, userName, currentModel]);

  return (
    <ChatScreen
      conversations={conversations}
      activeId={conversation.id}
      title={conversation.title}
      model={currentModel}
      userName={userName}
      messages={thread}
      busy={busy}
      context={contextOf(messages, activeWindow, toolCount)}
      usage={usageOf(messages)}
      pickerModels={pickerModels}
      onModelChange={changeModel}
      onSend={submit}
      onStop={stop}
      onNewChat={onNewChat}
      onSelectConversation={onSelectConversation}
      onShare={share}
    />
  );
}

export function AdminAiChat({ userName }: { userName: string }) {
  const [status, setStatus] = useState<AssistantStatus | null>(null);
  const [conversations, setConversations] = useState<AssistantConversation[]>([]);
  const [session, setSession] = useState<{
    conversation: AssistantConversation;
    messages: AssistantUIMessage[];
  } | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [chosenModel, setChosenModel] = useState<string | null>(null);

  const model =
    chosenModel && status?.models.some((entry) => entry.id === chosenModel)
      ? chosenModel
      : (status?.defaultModel ?? status?.models[0]?.id ?? "assistant");
  const modelWindow = status?.models.find((entry) => entry.id === model)?.contextWindow ?? 200_000;
  const toolCount = status?.tools.length ?? 0;
  const pickerModels = useMemo(
    () => (status ? pickerModelsOf(status.models, model) : []),
    [status, model],
  );

  const fetchInitial = useCallback(async () => {
    const [nextStatus, list] = await Promise.all([
      getAssistantStatus(),
      listAssistantConversations(),
    ]);
    const newest = list.conversations[0];
    const detail = newest ? await getAssistantConversation(newest.id) : null;
    return { nextStatus, list, detail };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const { nextStatus, list, detail } = await fetchInitial();
        if (cancelled) return;
        setStatus(nextStatus);
        setConversations(list.conversations);
        if (detail) setSession({ conversation: detail, messages: detail.messages });
      } catch (error) {
        if (!cancelled) setLoadError(errorMessage(error));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [fetchInitial]);

  const retryLoad = useCallback(() => {
    setLoadError(null);
    setLoading(true);
    void (async () => {
      try {
        const { nextStatus, list, detail } = await fetchInitial();
        setStatus(nextStatus);
        setConversations(list.conversations);
        if (detail) setSession({ conversation: detail, messages: detail.messages });
      } catch (error) {
        setLoadError(errorMessage(error));
      } finally {
        setLoading(false);
      }
    })();
  }, [fetchInitial]);

  const refreshConversations = useCallback(async () => {
    try {
      const list = await listAssistantConversations();
      setConversations(list.conversations);
      setSession((current) => {
        if (!current) return current;
        const updated = list.conversations.find(
          (conversation) => conversation.id === current.conversation.id,
        );
        return updated
          ? { ...current, conversation: { ...current.conversation, ...updated } }
          : current;
      });
    } catch {
      // The turn already streamed; a stale sidebar is not worth an error banner.
    }
  }, []);

  const newChat = useCallback(() => {
    setSession(null);
    setPending(null);
  }, []);

  const openConversation = useCallback(
    async (conversation: Conversation) => {
      if (session?.conversation.id === conversation.id) return;
      setStarting(true);
      try {
        const detail = await getAssistantConversation(conversation.id);
        setPending(null);
        setSession({ conversation: detail, messages: detail.messages });
      } catch (error) {
        setLoadError(errorMessage(error));
      } finally {
        setStarting(false);
      }
    },
    [session?.conversation.id],
  );

  const start = useCallback(
    async (text: string) => {
      if (starting) return;
      setStarting(true);
      try {
        const conversation = await createAssistantConversation(model);
        setConversations((current) => [conversation, ...current]);
        setSession({ conversation, messages: [] });
        setPending(text);
      } catch (error) {
        setLoadError(errorMessage(error));
      } finally {
        setStarting(false);
      }
    },
    [model, starting],
  );

  if (loading) {
    return (
      <div className="flex h-[calc(100dvh-3.5rem)] items-center justify-center">
        <Spinner size="lg" showLabel label="Loading AI Chat" />
      </div>
    );
  }

  if (loadError && !session) {
    return (
      <div className="flex h-[calc(100dvh-3.5rem)] items-center justify-center px-6">
        <EmptyState
          tone="error"
          icon={Sparkle}
          title="AI Chat could not load"
          description={loadError}
          onRetry={retryLoad}
        />
      </div>
    );
  }

  if (status && !status.enabled) {
    return (
      <div className="flex h-[calc(100dvh-3.5rem)] items-center justify-center px-6">
        <EmptyState
          icon={Sparkle}
          title="AI Chat is turned off"
          description="Set ADMIN_ASSISTANT_ENABLED=true and restart the ai-chat service to use the Console Assistant."
        />
      </div>
    );
  }

  if (session) {
    return (
      <ChatSession
        key={session.conversation.id}
        conversation={session.conversation}
        initialMessages={session.messages}
        model={session.conversation.model ?? model}
        modelWindow={modelWindow}
        toolCount={toolCount}
        userName={userName}
        pending={pending}
        conversations={conversations}
        pickerModels={pickerModels}
        onModelChange={setChosenModel}
        onPendingConsumed={() => setPending(null)}
        onTurnEnd={() => void refreshConversations()}
        onNewChat={newChat}
        onSelectConversation={(conversation) => {
          void openConversation(conversation);
        }}
      />
    );
  }

  return (
    <ChatScreen
      conversations={conversations}
      title="New chat"
      model={model}
      userName={userName}
      messages={[]}
      busy={false}
      context={{ limit: modelWindow, segments: [] }}
      pickerModels={pickerModels}
      onModelChange={setChosenModel}
      onSend={(text) => void start(text)}
      onNewChat={newChat}
      onSelectConversation={(conversation) => {
        void openConversation(conversation);
      }}
    />
  );
}
