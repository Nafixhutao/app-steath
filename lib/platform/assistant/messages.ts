import { z } from "zod";
import { truncate } from "./text";
import type { AssistantUIMessage } from "./types";

/**
 * The client sends the transcript, so nothing in it may be trusted: a user can
 * edit the request body. Everything here is a cap or a filter. Authority for
 * what the assistant can do lives in the tool registry on the server, never in
 * the transcript.
 */

/** Messages kept for the model. Older turns are dropped from the request; the
 *  provider-side window is enforced separately by the agent's compaction. */
export const MAX_MESSAGES = 80;
export const MAX_MESSAGE_CHARS = 8_000;
export const MAX_BODY_CHARS = 900_000;

const partSchema = z.looseObject({
  type: z.string().min(1).max(64),
});

export const uiMessageSchema = z.object({
  id: z.string().min(1).max(120),
  role: z.enum(["user", "assistant", "system"]),
  parts: z.array(partSchema).max(200),
  metadata: z.unknown().optional(),
});

export const requestSchema = z.object({
  id: z.string().min(1).max(120),
  // A long-lived tab keeps its whole transcript, so the wire cap is looser than
  // the window the model sees; the route keeps the newest MAX_MESSAGES. The body
  // size cap is what actually bounds this array.
  messages: z.array(uiMessageSchema).min(1).max(400),
  /** Optional per-turn model choice; validated against the provider catalog. */
  model: z.string().min(1).max(200).optional(),
  /** "none" keeps status lookups fast; medium/high opt into deeper reasoning. */
  thinking: z.enum(["none", "low", "medium", "high"]).optional(),
  trigger: z.string().optional(),
  messageId: z.string().optional(),
});

export type AssistantRequest = z.infer<typeof requestSchema>;

export type WireUserContent =
  | string
  | Array<{ type: "text"; text: string } | { type: "image_url"; image_url: { url: string } }>;

export type WireMessage =
  | { role: "user"; content: WireUserContent }
  | {
      role: "assistant";
      content: string | null;
      tool_calls: {
        id: string;
        type: "function";
        function: { name: string; arguments: string };
      }[];
    }
  | { role: "tool"; tool_call_id: string; content: string };

type Part = Record<string, unknown> & { type: string };

function textOf(parts: Part[]): string {
  return parts
    .filter((part) => part.type === "text" && typeof part.text === "string")
    .map((part) => part.text as string)
    .join("\n")
    .trim();
}

function isToolPart(part: Part): boolean {
  return part.type.startsWith("tool-") && part.type !== "tool-approval-request";
}

/**
 * Caps chosen so a turn with a few screenshots still fits MAX_BODY_CHARS. The
 * request cap matters as much as the per-message one: a transcript is replayed
 * on every turn, so without it a thread with one photo per message would resend
 * every photo until the body exceeded the limit.
 */
const MAX_IMAGES = 3;
const MAX_IMAGE_URL_CHARS = 240_000;
const MAX_REQUEST_IMAGES = 3;
const MAX_REQUEST_IMAGE_CHARS = 600_000;

type WireImage = { type: "image_url"; image_url: { url: string } };

/**
 * Only data URLs from the composer are accepted. An arbitrary URL here would
 * make the server fetch a host chosen by the client, so the wire format stays
 * limited to bytes the browser already read.
 */
function imageUrl(part: Part): string | null {
  if (part.type !== "file") return null;
  const url = typeof part.url === "string" ? part.url : "";
  if (url.length > MAX_IMAGE_URL_CHARS) return null;
  if (!/^data:image\/[a-z0-9.+-]+;base64,/i.test(url)) return null;
  return url;
}

/**
 * Which image parts may be sent this turn, newest first. The newest images are
 * kept because a follow-up question is usually about the screenshot just sent;
 * older ones become a text note so the model knows it is not seeing them.
 */
function imageAllowance(messages: AssistantUIMessage[]): Map<number, Set<number>> {
  const allowed = new Map<number, Set<number>>();
  let images = 0;
  let chars = 0;

  for (let messageIndex = messages.length - 1; messageIndex >= 0; messageIndex -= 1) {
    const parts = (messages[messageIndex].parts ?? []) as Part[];
    for (let partIndex = parts.length - 1; partIndex >= 0; partIndex -= 1) {
      const url = imageUrl(parts[partIndex]);
      if (!url) continue;
      if (images >= MAX_REQUEST_IMAGES || chars + url.length > MAX_REQUEST_IMAGE_CHARS) continue;

      const keep = allowed.get(messageIndex) ?? new Set<number>();
      keep.add(partIndex);
      allowed.set(messageIndex, keep);
      images += 1;
      chars += url.length;
    }
  }

  return allowed;
}

function userContent(
  parts: Part[],
  allowed?: Set<number>,
): {
  text: string;
  images: WireImage[];
  omitted: number;
} {
  const text = textOf(parts);
  const images: WireImage[] = [];
  let omitted = 0;

  for (const [index, part] of parts.entries()) {
    const url = imageUrl(part);
    if (!url) continue;
    if (!allowed?.has(index) || images.length >= MAX_IMAGES) {
      omitted += 1;
      continue;
    }
    images.push({ type: "image_url", image_url: { url } });
  }

  return { text, images, omitted };
}

function omittedNote(count: number): string {
  if (count === 0) return "";
  return `[${count} image${count === 1 ? " was" : "s were"} sent earlier and omitted from this turn to keep the request small]`;
}

function toolResult(
  part: Part,
): { callId: string; name: string; input: unknown; output: string } | null {
  const callId = typeof part.toolCallId === "string" ? part.toolCallId : "";
  const name = part.type.slice("tool-".length);
  if (!callId || !name) return null;

  const state = part.state;
  if (state !== "output-available" && state !== "output-error") return null;

  const output =
    state === "output-error"
      ? JSON.stringify({ error: String(part.errorText ?? "tool failed") })
      : toolText(part.output);

  return {
    callId,
    name,
    input: part.input ?? {},
    output: truncate(output, 16_000),
  };
}

/**
 * `output` is an `AssistantToolOutput`; the model must see its `text` field, not
 * the UI wrapper. Older or hand-edited payloads fall back to their JSON form.
 */
function toolText(output: unknown): string {
  if (typeof output === "string") return output;
  if (
    output &&
    typeof output === "object" &&
    typeof (output as { text?: unknown }).text === "string"
  ) {
    return (output as { text: string }).text;
  }
  return JSON.stringify(output ?? null);
}

/**
 * Converts the stored AI SDK transcript into the OpenAI wire shape. Grouping
 * matters: every `tool` message must follow the assistant message that declared
 * the call, or the provider rejects the whole request.
 *
 * A single UI message can hold several steps (text, tool call, result, text).
 * They are split on `step-start` so the replay matches what actually happened:
 * the model's later text must not be replayed before the tool result it was
 * written from. Flattening a turn also makes the model believe it already
 * answered and then received the data anyway.
 */
export function toWireMessages(messages: AssistantUIMessage[]): WireMessage[] {
  const wire: WireMessage[] = [];
  const images = imageAllowance(messages);

  for (const [messageIndex, message] of messages.entries()) {
    const parts = (message.parts ?? []) as Part[];

    if (message.role === "user") {
      const { text, images: attached, omitted } = userContent(parts, images.get(messageIndex));
      const content = [text ? truncate(text, MAX_MESSAGE_CHARS) : "", omittedNote(omitted)]
        .filter(Boolean)
        .join("\n\n");

      if (attached.length > 0) {
        wire.push({
          role: "user",
          content: [...(content ? [{ type: "text" as const, text: content }] : []), ...attached],
        });
      } else if (content) {
        wire.push({ role: "user", content });
      }
      continue;
    }

    if (message.role !== "assistant") continue;

    let segment: Part[] = [];
    const flush = () => {
      if (segment.length === 0) return;
      const content = textOf(segment);
      const calls = segment
        .filter(isToolPart)
        .map(toolResult)
        .filter((call): call is NonNullable<typeof call> => call !== null);

      if (content || calls.length > 0) {
        wire.push({
          role: "assistant",
          content: content ? truncate(content, MAX_MESSAGE_CHARS) : null,
          tool_calls: calls.map((call) => ({
            id: call.callId,
            type: "function" as const,
            function: { name: call.name, arguments: JSON.stringify(call.input) },
          })),
        });

        for (const call of calls) {
          wire.push({ role: "tool", tool_call_id: call.callId, content: call.output });
        }
      }

      segment = [];
    };

    for (const part of parts) {
      if (part.type === "step-start") {
        flush();
        continue;
      }
      segment.push(part);
    }
    flush();
  }

  return wire;
}

export function hasImageContent(messages: WireMessage[]): boolean {
  return messages.some((message) => message.role === "user" && typeof message.content !== "string");
}

/**
 * Rough size of the request the provider will see, used to claim budget before
 * a run starts. Text is ~4 characters per token; an image is charged a flat
 * estimate because its base64 data URL says nothing about the decoded size.
 * This is a reservation, not a bill: the agent's `context` events report the
 * real usage and `recordUsage` reconciles against it.
 */
export function estimateWireTokens(wire: WireMessage[]): number {
  let chars = 0;
  let images = 0;

  for (const message of wire) {
    if (message.role === "user") {
      if (typeof message.content === "string") {
        chars += message.content.length;
      } else {
        for (const part of message.content) {
          if (part.type === "text") chars += part.text.length;
          else images += 1;
        }
      }
      continue;
    }

    if (message.role === "assistant") {
      chars += message.content?.length ?? 0;
      for (const call of message.tool_calls) {
        chars += call.function.name.length + call.function.arguments.length;
      }
      continue;
    }

    chars += message.content.length;
  }

  return Math.ceil(chars / 4) + images * 1_500;
}

export function lastUserText(messages: AssistantUIMessage[]): string {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message.role !== "user") continue;
    const text = textOf((message.parts ?? []) as Part[]);
    if (text) return text;
  }
  return "";
}
