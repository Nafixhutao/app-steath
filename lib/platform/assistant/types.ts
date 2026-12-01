import type { UIMessage } from "ai";

/**
 * The model catalog the agent reports from the provider's own `/models`
 * endpoint. `contextWindow` is the number the context meter and the trimming
 * budget are based on, so nothing here is a hard-coded guess.
 */
export type AssistantModel = {
  id: string;
  contextWindow: number;
  maxOutputTokens: number;
  tools: boolean;
  /** The provider serves this model over a chat completion endpoint. */
  chat?: boolean;
  /** The provider accepts image input for this model. */
  vision: boolean;
  reasoning: boolean;
  canDisableThinking: boolean;
  thinkingLevels: string[];
  /** Measured output speed in tokens per second, once a run has been observed. */
  outputSpeed?: number;
  /** Vendor list price in USD per 1M tokens, when a public price is known. */
  price?: { input: number; output: number };
};

/** Real token accounting for the last step of an answer. */
export type AssistantContext = {
  window: number;
  prompt: number;
  completion: number;
  /** Messages dropped to keep the request inside the window. */
  dropped: number;
  /** Prompt the provider inserts itself; measured, not assumed. */
  overhead: number;
  /** True when the provider reported no usage and the size is an estimate. */
  estimated: boolean;
  /** Reasoning tokens the provider charged for this step. */
  reasoning?: number;
  /** Prompt tokens the provider served from its cache, when reported. */
  cached?: number;
};

export type AssistantMessageMetadata = {
  model?: string;
  /** ISO timestamp of when the turn was stored, used by the thread. */
  createdAt?: string;
  context?: AssistantContext;
  /** Conversation this message belongs to, so a stale tab cannot append elsewhere. */
  conversationId?: string;
  finishReason?: string;
  /** Time spent in the model's reasoning phase, when the provider streamed it. */
  reasoningMs?: number;
};

/** Live phase of a run, streamed as a transient data part. */
export type AssistantRunStatus = {
  phase: "thinking" | "tool" | "composing";
  step: number;
  elapsedMs: number;
  tool?: string;
};

export type AssistantUIMessage = UIMessage<
  AssistantMessageMetadata,
  { status: AssistantRunStatus }
>;

/**
 * What a tool part carries in `output`. `text` is the exact string the model
 * read, so a later turn can rebuild the transcript from the client payload
 * without a second database lookup; the rest is what the UI renders.
 */
export type AssistantToolOutput = {
  ok: boolean;
  summary: string;
  href?: string;
  truncated?: boolean;
  text?: string;
  error?: string;
  ms?: number;
};

export type AssistantConversation = {
  id: string;
  title: string;
  model: string | null;
  createdAt: string;
  updatedAt: string;
};

export type AssistantConversationDetail = AssistantConversation & {
  messages: AssistantUIMessage[];
};

export type AssistantUsage = {
  day: string;
  requests: number;
  promptTokens: number;
  completionTokens: number;
  budgetTokens: number;
};

/** One NDJSON line from the Rust agent. */
export type AgentEvent =
  | { type: "step"; step: number }
  | { type: "reasoning"; delta: string }
  | { type: "text"; delta: string }
  | { type: "tool_call"; id: string; name: string; input: unknown }
  | {
      type: "tool_result";
      id: string;
      ok: boolean;
      ms: number;
      output: string;
      truncated: boolean;
      summary?: string;
      href?: string;
      error?: string;
    }
  | {
      type: "context";
      window: number;
      prompt: number;
      completion: number;
      dropped: number;
      overhead: number;
      estimated: boolean;
      reasoning: number;
      cached: number;
    }
  | { type: "compacted"; dropped: number; shrunk: number }
  | {
      type: "done";
      reason: string;
      prompt: number;
      completion: number;
      steps: number;
      /** Milliseconds the provider spent streaming tokens, not counting queueing. */
      decode_ms: number;
    }
  | { type: "error"; code: string; message: string };
