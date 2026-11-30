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

/** Caps chosen so a turn with a few screenshots still fits MAX_BODY_CHARS. */
const MAX_IMAGES = 3;
const MAX_IMAGE_URL_CHARS = 240_000;

type WireImage = { type: "image_url"; image_url: { url: string } };

/**
 * Only data URLs from the composer are accepted. An arbitrary URL here would
 * make the server fetch a host chosen by the client, so the wire format stays
 * limited to bytes the browser already read.
 */
function imageParts(parts: Part[]): WireImage[] {
  const images: WireImage[] = [];
  for (const part of parts) {
    if (images.length >= MAX_IMAGES) break;
    if (part.type !== "file") continue;
    const url = typeof part.url === "string" ? part.url : "";
    if (url.length > MAX_IMAGE_URL_CHARS) continue;
    if (!/^data:image\/[a-z0-9.+-]+;base64,/i.test(url)) continue;
    images.push({ type: "image_url", image_url: { url } });
  }
  return images;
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
 */
export function toWireMessages(messages: AssistantUIMessage[]): WireMessage[] {
  const wire: WireMessage[] = [];

  for (const message of messages) {
    const parts = (message.parts ?? []) as Part[];

    if (message.role === "user") {
      const text = textOf(parts);
      const images = imageParts(parts);
      if (images.length > 0) {
        wire.push({
          role: "user",
          content: [
            ...(text ? [{ type: "text" as const, text: truncate(text, MAX_MESSAGE_CHARS) }] : []),
            ...images,
          ],
        });
      } else if (text) {
        wire.push({ role: "user", content: truncate(text, MAX_MESSAGE_CHARS) });
      }
      continue;
    }

    if (message.role !== "assistant") continue;

    const content = textOf(parts);
    const calls = parts
      .filter(isToolPart)
      .map(toolResult)
      .filter((call): call is NonNullable<typeof call> => call !== null);

    if (calls.length === 0) {
      if (content)
        wire.push({
          role: "assistant",
          content: truncate(content, MAX_MESSAGE_CHARS),
          tool_calls: [],
        });
      continue;
    }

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

  return wire;
}

export function hasImageContent(messages: WireMessage[]): boolean {
  return messages.some((message) => message.role === "user" && typeof message.content !== "string");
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
