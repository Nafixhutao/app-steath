import { describe, expect, it } from "vitest";
import { redact, redactEmails, redactValue } from "@/lib/platform/assistant/redact";
import {
  toWireMessages,
  hasImageContent,
  estimateWireTokens,
} from "@/lib/platform/assistant/messages";
import { priceOf } from "@/lib/platform/assistant/pricing";
import { shape, toolBudget } from "@/lib/platform/assistant/tools";
import { truncate } from "@/lib/platform/assistant/text";
import type { AssistantUIMessage } from "@/lib/platform/assistant/types";

/**
 * The assistant's pure edges: what leaves the server toward the model. A leak
 * here would not fail a page render, so it is pinned by tests instead.
 */

describe("redaction", () => {
  it("masks the local part of an email but keeps the domain", () => {
    expect(redactEmails("contact nafi@example.com for details")).toBe(
      "contact n***@example.com for details",
    );
  });

  it("removes provider keys, git tokens, and DSN passwords", () => {
    const text = [
      "key sk-f6a6ebf33ea795e2-uvc0z5-8dcdb44f",
      "token ghp_abcdefghijklmnopqrstuvwxyz012345",
      "dsn postgresql://stealth:hunter2@db:5432/app",
    ].join("\n");

    const out = redact(text);
    expect(out).not.toContain("sk-f6a6ebf33ea795e2");
    expect(out).not.toContain("ghp_abcdefghijklmnop");
    expect(out).not.toContain("hunter2");
    expect(out).toContain("[redacted-secret]");
  });

  it("drops credential-shaped object keys and keeps the rest of the shape", () => {
    const out = redactValue({
      id: "env_1",
      key: "DATABASE_URL",
      value: "postgresql://stealth:hunter2@db/app",
      password: "hunter2",
      nested: [{ apiKey: "sk-f6a6ebf33ea795e2-uvc0z5-8dcdb44f" }],
    }) as Record<string, unknown>;

    expect(out.password).toBe("[redacted]");
    expect(out.id).toBe("env_1");
    // `value` is too generic a key to drop wholesale (metrics use it too), so a
    // DSN in it is scrubbed by the string pass instead of removed.
    expect(out.value).toBe("[redacted-secret]db/app");
    expect(JSON.stringify(out)).not.toContain("hunter2");
    expect((out.nested as Record<string, unknown>[])[0].apiKey).toBe("[redacted]");
  });
});

function uiMessage(
  role: "user" | "assistant",
  parts: Record<string, unknown>[],
  id = "m1",
): AssistantUIMessage {
  return { id, role, parts } as unknown as AssistantUIMessage;
}

describe("toWireMessages", () => {
  it("keeps a tool call and its result in the order the provider requires", () => {
    const wire = toWireMessages([
      uiMessage("user", [{ type: "text", text: "why did it fail?" }]),
      uiMessage("assistant", [
        { type: "step-start" },
        {
          type: "tool-get_deployment",
          toolCallId: "call_1",
          state: "output-available",
          input: { deploymentId: "dep_1" },
          output: { ok: true, summary: "failed", text: '{"error":"boom"}' },
        },
        { type: "step-start" },
        { type: "text", text: "The build failed." },
      ]),
    ]);

    expect(wire).toHaveLength(4);
    expect(wire[0]).toEqual({ role: "user", content: "why did it fail?" });

    const assistant = wire[1];
    expect(assistant.role).toBe("assistant");
    if (assistant.role !== "assistant") throw new Error("unreachable");
    expect(assistant.content).toBeNull();
    expect(assistant.tool_calls).toEqual([
      {
        id: "call_1",
        type: "function",
        function: { name: "get_deployment", arguments: '{"deploymentId":"dep_1"}' },
      },
    ]);

    // The model must see the exact text it read, not the UI wrapper.
    expect(wire[2]).toEqual({ role: "tool", tool_call_id: "call_1", content: '{"error":"boom"}' });

    // The answer was written after the result, so replay must keep it after the
    // result instead of moving it in front of the call that produced it.
    expect(wire[3]).toEqual({
      role: "assistant",
      content: "The build failed.",
      tool_calls: [],
    });
  });

  it("ignores parts that carry no wire meaning", () => {
    const wire = toWireMessages([
      uiMessage("assistant", [{ type: "step-start" }, { type: "text", text: "hi" }]),
    ]);

    expect(wire).toEqual([{ role: "assistant", content: "hi", tool_calls: [] }]);
  });

  it("caps an oversized user message", () => {
    const wire = toWireMessages([uiMessage("user", [{ type: "text", text: "x".repeat(9_000) }])]);
    const first = wire[0];
    expect(first.role).toBe("user");
    if (first.role !== "user") throw new Error("unreachable");
    expect(first.content.length).toBeLessThanOrEqual(8_000);
  });

  it("sends an image data URL as a multi-part user turn", () => {
    const url = "data:image/png;base64,iVBORw0KGgo=";
    const wire = toWireMessages([
      uiMessage("user", [
        { type: "file", mediaType: "image/png", filename: "bug.png", url },
        { type: "text", text: "what is wrong here?" },
      ]),
    ]);

    expect(wire).toEqual([
      {
        role: "user",
        content: [
          { type: "text", text: "what is wrong here?" },
          { type: "image_url", image_url: { url } },
        ],
      },
    ]);
    expect(hasImageContent(wire)).toBe(true);
  });

  it("does not let a remote URL or a non-image file reach the provider", () => {
    const wire = toWireMessages([
      uiMessage("user", [
        { type: "file", mediaType: "image/png", url: "https://example.com/a.png" },
        { type: "file", mediaType: "text/plain", url: "data:text/plain;base64,aGk=" },
      ]),
    ]);

    expect(wire).toEqual([]);
    expect(hasImageContent(wire)).toBe(false);
  });

  it("estimates text at four characters per token and images at a flat cost", () => {
    const wire = toWireMessages([uiMessage("user", [{ type: "text", text: "a".repeat(400) }])]);
    expect(estimateWireTokens(wire)).toBe(100);

    const withImage = toWireMessages([
      uiMessage("user", [
        { type: "text", text: "look" },
        { type: "file", mediaType: "image/png", url: `data:image/png;base64,${"A".repeat(4_000)}` },
      ]),
    ]);
    // The base64 length must not be read as prompt text; one image is 1,500.
    expect(estimateWireTokens(withImage)).toBe(1_501);
  });

  it("does not resend every historical image on every turn", () => {
    const photo = (id: number) => `data:image/png;base64,${"A".repeat(1_000)}${id}`;
    const wire = toWireMessages(
      [1, 2, 3, 4].map((id) =>
        uiMessage(
          "user",
          [
            { type: "text", text: `photo ${id}` },
            { type: "file", mediaType: "image/png", url: photo(id) },
          ],
          `m${id}`,
        ),
      ),
    );

    // Only the newest three images are attached; the oldest becomes a note.
    const attached = wire.filter((message) => Array.isArray(message.content));
    expect(attached).toHaveLength(3);
    expect(wire[0]).toMatchObject({ role: "user" });
    expect((wire[0] as { content: string }).content).toContain("omitted");
    expect((wire[0] as { content: string }).content).toContain("photo 1");
    expect(hasImageContent(wire)).toBe(true);
  });

  it("stops attaching images before the request body limit", () => {
    // Each URL is under the per-image cap but three of them exceed the request
    // budget, so only the two newest may be sent.
    const url = `data:image/png;base64,${"A".repeat(230_000)}`;
    const wire = toWireMessages(
      [1, 2, 3].map((id) =>
        uiMessage(
          "user",
          [
            { type: "text", text: `photo ${id}` },
            { type: "file", mediaType: "image/png", url },
          ],
          `m${id}`,
        ),
      ),
    );

    expect(wire.filter((message) => Array.isArray(message.content))).toHaveLength(2);
  });
});

describe("truncate", () => {
  it("counts code points so a multi-byte character cannot overflow the budget", () => {
    const text = "🚀".repeat(50);
    const out = truncate(text, 10);
    expect(Array.from(out)).toHaveLength(10);
    expect(out.endsWith("…")).toBe(true);
  });
});

describe("tool result budgets", () => {
  it("scales the cap by tool class", () => {
    expect(toolBudget("platform_overview", 12_000)).toBe(4_000);
    expect(toolBudget("infrastructure_health", 12_000)).toBe(24_000);
    expect(toolBudget("get_deployment", 12_000)).toBe(8_000);
    expect(toolBudget("unknown_tool", 12_000)).toBe(12_000);
  });

  it("tells the model how much the preview dropped", () => {
    const rows = Array.from({ length: 500 }, (_, index) => ({ index, text: "padding" }));
    const shaped = shape({ rows }, 2_000);

    expect(shaped.truncated).toBe(true);
    const parsed = JSON.parse(shaped.text) as Record<string, unknown>;
    expect(parsed.truncated).toBe(true);
    expect(parsed.originalCharacters as number).toBeGreaterThan(2_000);
    expect(parsed.shownCharacters as number).toBeGreaterThan(0);
    expect(String(parsed.note)).toContain(String(parsed.originalCharacters));
    expect(String(parsed.note)).toContain("only the first");
    expect(Array.from(String(parsed.preview))).toHaveLength(parsed.shownCharacters as number);
  });
});

describe("pricing", () => {
  it("finds a vendor price behind the gateway's provider prefix", () => {
    expect(priceOf("Laudddddd/glm-5.3-flash")).toEqual({ input: 0.15, output: 0.5 });
  });

  it("leaves a model with no published price unknown instead of free", () => {
    expect(priceOf("Laudddddd/Atria-Dawn")).toBeNull();
  });

  it("charges the base list price for checkpoint and tuning variants", () => {
    expect(priceOf("Garter/deepseek-v4.1-flash-1017")).toEqual({ input: 0.3, output: 1.2 });
    expect(priceOf("Garter/deepseek-v4.1-flash-1017-uncen")).toEqual({
      input: 0.3,
      output: 1.2,
    });
    expect(priceOf("Koromha/az/DeepSeek-V4.1-Flash-1017")).toEqual({
      input: 0.3,
      output: 1.2,
    });
    expect(priceOf("Koromha/fw/deepseek-v4p1-flash-1017")).toEqual({
      input: 0.3,
      output: 1.2,
    });
  });

  it("does not reuse the list price for a different commercial offer", () => {
    expect(priceOf("Purffu/deepseek-v4.1-flash-economy")).toBeNull();
    expect(priceOf("Koromha/deepseek-v4.1-flash-fast")).toBeNull();
    expect(priceOf("tokenrouter/deepseek/deepseek-v4.1-flash-1017-free")).toBeNull();
  });
});
