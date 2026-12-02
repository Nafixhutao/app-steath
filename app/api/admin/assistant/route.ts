import { createUIMessageStream, createUIMessageStreamResponse, generateId } from "ai";
import { withAdmin } from "@/lib/platform/api";
import { ApiError } from "@/lib/platform/api-error";
import { requireAssistant } from "@/lib/platform/assistant/config";
import { assistantInstructions } from "@/lib/platform/assistant/instructions";
import {
  MAX_BODY_CHARS,
  MAX_MESSAGES,
  estimateWireTokens,
  hasImageContent,
  requestSchema,
  toWireMessages,
} from "@/lib/platform/assistant/messages";
import { listModels, streamRun } from "@/lib/platform/assistant/provider";
import { activeAssistantProvider } from "@/lib/platform/assistant/providers";
import {
  recordModelSpeed,
  recordUsage,
  requireConversation,
  reserveBudget,
  saveMessages,
} from "@/lib/platform/assistant/store";
import { toolDefinitions } from "@/lib/platform/assistant/tools";
import type {
  AssistantContext,
  AssistantMessageMetadata,
  AssistantModel,
  AssistantRunStatus,
  AssistantToolOutput,
  AssistantUIMessage,
} from "@/lib/platform/assistant/types";

/**
 * The chat endpoint. It owns everything the Rust agent does not: the admin
 * session, conversation ownership, the token budget, the transcript shape, and
 * persistence.
 *
 * The agent streams NDJSON, which is translated here into the AI SDK UI message
 * protocol. Keeping that translation on this side means the agent never has to
 * track an SDK version, and the browser keeps using `useChat` unchanged.
 */

function pickModel(models: AssistantModel[], preferred: string): string {
  const match = models.find((model) => model.id === preferred);
  if (match) return match.id;

  const toolCapable = models.find((model) => model.tools !== false);
  return toolCapable?.id ?? models[0]?.id ?? preferred;
}

function mapFinish(reason: string): "stop" | "length" | "content-filter" | "other" {
  switch (reason) {
    case "length":
      return "length";
    case "content_filter":
      return "content-filter";
    case "max_steps":
      return "other";
    default:
      return "stop";
  }
}

function isAbort(error: unknown): boolean {
  return error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError");
}

export async function POST(request: Request) {
  return withAdmin(request, async (actor) => {
    const config = requireAssistant();

    const raw = await request.text();
    if (raw.length > MAX_BODY_CHARS) {
      throw new ApiError(413, "body_too_large", "The conversation payload is too large.");
    }

    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      throw new ApiError(400, "invalid_body", "Invalid request body.");
    }

    const parsed = requestSchema.safeParse(body);
    if (!parsed.success) {
      throw new ApiError(422, "invalid_body", "The conversation payload is not valid.", {
        issues: parsed.error.issues.slice(0, 8).map((issue) => issue.path.join(".")),
      });
    }

    const conversationId = parsed.data.id;

    // Keep the newest turns, anchored on a user message so a tool call and its
    // results are never separated. Everything after that user message is a
    // contiguous, complete exchange.
    const all = parsed.data.messages as AssistantUIMessage[];
    let start = Math.max(0, all.length - MAX_MESSAGES);
    while (start < all.length && all[start].role !== "user") start += 1;
    const uiMessages = all.slice(start);

    await requireConversation(actor.userId, conversationId);

    if (uiMessages[uiMessages.length - 1]?.role !== "user") {
      throw new ApiError(422, "invalid_body", "The last message must be from the user.");
    }

    const wire = toWireMessages(uiMessages);
    if (!wire.some((message) => message.role === "user")) {
      throw new ApiError(422, "invalid_body", "The conversation has no user message.");
    }

    const provider = await activeAssistantProvider().catch(() => null);
    const models = await listModels(config).catch(() => []);
    const requested = parsed.data.model ?? "";
    const available = models.some((entry) => entry.id === requested);
    const model = pickModel(models, available ? requested : provider?.defaultModel || config.model);
    if (!model) {
      throw new ApiError(
        503,
        "assistant_no_model",
        "No model is configured for the assistant. Set a default model in Admin → Settings → AI providers.",
      );
    }

    // The database provider is passed per run so the agent can use a provider
    // the admin added without a redeploy. The environment fallback stays on the
    // agent, so its key is not retransmitted on every turn.
    const providerInput =
      provider?.source === "database"
        ? { baseUrl: provider.baseUrl, apiKey: provider.apiKey }
        : undefined;

    // The transcript carries bytes, but only a vision model can read them. Say
    // so before spending a request the provider will reject.
    if (hasImageContent(wire) && models.find((entry) => entry.id === model)?.vision === false) {
      throw new ApiError(
        422,
        "model_no_vision",
        "The selected model cannot read images. Choose a model with the Vision badge.",
      );
    }

    // Claim the budget before the provider is called. The prompt estimate is
    // capped at the model window because the agent compacts anything larger,
    // and the output allowance is added so a normal run cannot spend the day
    // over its cap without having claimed the tokens first.
    const contextWindow = models.find((entry) => entry.id === model)?.contextWindow ?? 128_000;
    const reservedTokens =
      Math.min(estimateWireTokens(wire), contextWindow) + config.maxOutputTokens;
    const reservation = await reserveBudget(actor.userId, reservedTokens);
    if (!reservation.reserved) {
      throw new ApiError(
        429,
        "assistant_budget_exhausted",
        `The daily assistant budget of ${config.dailyTokenBudget.toLocaleString("en-US")} tokens is spent. It resets at 00:00 UTC.`,
      );
    }

    const runId = generateId();
    const assistantMessageId = generateId();
    const tools = toolDefinitions();
    const startedAt = Date.now();
    // A regenerate re-sends the same user turn with the answer removed, so the
    // store has to replace the old answer instead of appending a second one.
    const regenerate = parsed.data.trigger === "regenerate-message";

    let context: AssistantContext | undefined;
    let dropped = 0;
    let reason = "stop";
    let usage = { prompt: 0, completion: 0 };
    // Each `context` event reports one step's real usage. Keeping the sum means
    // a run that dies mid-loop still charges what it already spent; `done`
    // stays authoritative because it covers every step.
    let stepUsage = { prompt: 0, completion: 0 };
    let decodeMs = 0;
    const thinking = parsed.data.thinking ?? "none";

    const stream = createUIMessageStream<AssistantUIMessage>({
      originalMessages: uiMessages,
      generateId: () => assistantMessageId,
      execute: async ({ writer }) => {
        writer.write({ type: "start", messageId: assistantMessageId });
        writer.write({ type: "start-step" });

        let textId = `text-${runId}-1`;
        let reasoningId = `reasoning-${runId}-1`;
        let textOpen = false;
        let reasoningOpen = false;
        let reasoningStartedAt = 0;
        let reasoningMs = 0;
        let stepOpen = true;
        let step = 1;

        let phase: AssistantRunStatus["phase"] = "thinking";
        let currentTool: string | undefined;
        const announcedCalls = new Set<string>();
        const writeStatus = () => {
          writer.write({
            type: "data-status",
            id: "run-status",
            data: {
              phase,
              step,
              elapsedMs: Date.now() - startedAt,
              ...(currentTool ? { tool: currentTool } : {}),
            },
            transient: true,
          });
        };
        writeStatus();
        const heartbeat = setInterval(writeStatus, 2_000);

        const closeText = () => {
          if (!textOpen) return;
          writer.write({ type: "text-end", id: textId });
          textOpen = false;
        };
        const closeReasoning = () => {
          if (!reasoningOpen) return;
          writer.write({ type: "reasoning-end", id: reasoningId });
          reasoningOpen = false;
          reasoningMs += Date.now() - reasoningStartedAt;
        };
        const closeStep = () => {
          if (!stepOpen) return;
          closeText();
          closeReasoning();
          writer.write({ type: "finish-step" });
          stepOpen = false;
        };

        try {
          for await (const event of streamRun(config, {
            runId,
            adminUserId: actor.userId,
            model,
            system: assistantInstructions(new Date(), model),
            messages: wire,
            tools,
            thinking,
            provider: providerInput,
            signal: request.signal,
          })) {
            switch (event.type) {
              case "step": {
                closeStep();
                step = event.step;
                textId = `text-${runId}-${step}`;
                reasoningId = `reasoning-${runId}-${step}`;
                phase = step > 1 ? "composing" : "thinking";
                currentTool = undefined;
                writer.write({ type: "start-step" });
                stepOpen = true;
                writeStatus();
                break;
              }
              case "reasoning": {
                if (!reasoningOpen) {
                  writer.write({ type: "reasoning-start", id: reasoningId });
                  reasoningOpen = true;
                  reasoningStartedAt = Date.now();
                }
                writer.write({ type: "reasoning-delta", id: reasoningId, delta: event.delta });
                break;
              }
              case "text": {
                closeReasoning();
                phase = "composing";
                if (!textOpen) {
                  writer.write({ type: "text-start", id: textId });
                  textOpen = true;
                  writeStatus();
                }
                writer.write({ type: "text-delta", id: textId, delta: event.delta });
                break;
              }
              case "tool_call": {
                announcedCalls.add(event.id);
                closeReasoning();
                closeText();
                phase = "tool";
                currentTool = event.name;
                writeStatus();
                writer.write({
                  type: "tool-input-available",
                  toolCallId: event.id,
                  toolName: event.name,
                  input: event.input,
                });
                break;
              }
              case "tool_result": {
                if (!announcedCalls.has(event.id)) {
                  // An orphaned result would make the UI stream abort and take
                  // the whole answer with it. Drop it and keep the text.
                  console.error(
                    `assistant run ${runId} dropped a result for unannounced tool call ${event.id}`,
                  );
                  break;
                }
                phase = "composing";
                currentTool = undefined;
                writeStatus();
                const output: AssistantToolOutput = {
                  ok: event.ok,
                  summary: event.summary ?? (event.ok ? "Done" : "Failed"),
                  href: event.href,
                  truncated: event.truncated,
                  text: event.output,
                  error: event.error,
                  ms: event.ms,
                };
                writer.write({
                  type: "tool-output-available",
                  toolCallId: event.id,
                  output,
                });
                break;
              }
              case "context": {
                context = {
                  window: event.window,
                  prompt: event.prompt,
                  completion: event.completion,
                  dropped: event.dropped,
                  overhead: event.overhead,
                  estimated: event.estimated,
                  reasoning: event.reasoning,
                  cached: event.cached,
                };
                stepUsage = {
                  prompt: stepUsage.prompt + event.prompt,
                  completion: stepUsage.completion + event.completion,
                };
                // Compaction runs before each step, so a later step reports 0.
                // The meter should keep the largest trim the run needed.
                dropped = Math.max(dropped, event.dropped);
                break;
              }
              case "compacted": {
                dropped = Math.max(dropped, event.dropped);
                break;
              }
              case "done": {
                reason = event.reason;
                usage = { prompt: event.prompt, completion: event.completion };
                decodeMs = event.decode_ms;
                break;
              }
              case "error": {
                reason = "error";
                writer.write({ type: "error", errorText: event.message });
                break;
              }
            }
          }
        } catch (error) {
          if (!isAbort(error)) {
            console.error(`assistant run ${runId} failed`, error);
            reason = "error";
            writer.write({
              type: "error",
              errorText: "The assistant stopped unexpectedly. The error is in the server log.",
            });
          } else {
            reason = "aborted";
          }
        } finally {
          clearInterval(heartbeat);
          closeStep();
          const metadata: AssistantMessageMetadata = {
            model,
            conversationId,
            createdAt: new Date().toISOString(),
            finishReason: reason,
            ...(reasoningMs > 0 ? { reasoningMs } : {}),
            ...(context ? { context: { ...context, dropped } } : {}),
          };
          writer.write({ type: "message-metadata", messageMetadata: metadata });
          writer.write({ type: "finish", finishReason: mapFinish(reason) });
        }
      },
      async onEnd({ responseMessage, isAborted }) {
        const lastUser = [...uiMessages].reverse().find((message) => message.role === "user");
        const messages = lastUser ? [lastUser, responseMessage] : [responseMessage];

        try {
          await saveMessages({
            adminUserId: actor.userId,
            conversationId,
            model,
            messages,
            regenerate,
          });
        } catch (error) {
          console.error(`assistant could not persist conversation ${conversationId}`, error);
        }

        const totals =
          usage.prompt + usage.completion > 0
            ? usage
            : { prompt: stepUsage.prompt, completion: stepUsage.completion };

        try {
          await recordUsage(actor.userId, totals.prompt, totals.completion, reservedTokens);
        } catch (error) {
          console.error("assistant could not record usage", error);
        }

        try {
          await recordModelSpeed(model, totals.completion, decodeMs);
        } catch (error) {
          console.error("assistant could not record model speed", error);
        }

        console.info(
          `assistant run ${runId} model=${model} thinking=${thinking} steps_ctx=${context ? "yes" : "no"} dropped=${dropped} aborted=${isAborted} ms=${Date.now() - startedAt} tokens=${totals.prompt}/${totals.completion}`,
        );
      },
    });

    return createUIMessageStreamResponse({
      stream,
      headers: {
        "cache-control": "no-store",
        // Caddy must not buffer the event stream.
        "x-accel-buffering": "no",
      },
    });
  });
}
