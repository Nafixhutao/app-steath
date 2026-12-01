import { describe, expect, it } from "vitest";
import { initialChatModel, pickerModelsOf } from "@/lib/admin/model-picker";
import type { AssistantModel } from "@/lib/platform/assistant/types";

function model(id: string, overrides: Partial<AssistantModel> = {}): AssistantModel {
  return {
    id,
    contextWindow: 128_000,
    maxOutputTokens: 8_192,
    tools: true,
    vision: false,
    reasoning: true,
    canDisableThinking: true,
    thinkingLevels: [],
    ...overrides,
  };
}

/**
 * A gateway serves many vendors from one provider. The picker must not treat
 * the id's first segment as the provider and hide every other vendor.
 */

describe("chat model picker", () => {
  it("keeps every tool-capable model from the active provider", () => {
    const picker = pickerModelsOf([
      model("deepseek/deepseek-v4.1-flash-1017"),
      model("openai/gpt-4o-mini"),
      model("google/gemini-3.8-flash"),
      model("openai/text-embedding-3-small", { tools: false }),
    ]);

    expect(picker.map((entry) => entry.id)).toEqual([
      "deepseek/deepseek-v4.1-flash-1017",
      "openai/gpt-4o-mini",
      "google/gemini-3.8-flash",
    ]);
  });

  it("drops the repeated vendor prefix so the model suffix stays readable", () => {
    const [entry] = pickerModelsOf([
      model("deepseek/deepseek-v4.1-flash-1017-free", {
        price: { input: 0.3, output: 1.2 },
        outputSpeed: 42,
      }),
    ]);

    expect(entry).toMatchObject({
      name: "v4.1-flash-1017-free",
      provider: "deepseek",
      priceKnown: true,
      speedKnown: true,
      context: 128_000,
    });
    expect(entry.capabilities).toEqual(["tools", "reasoning"]);
  });

  it("hides models the provider cannot serve over a chat endpoint", () => {
    const picker = pickerModelsOf([
      model("deepseek/deepseek-v4.1-flash-1017", { chat: true }),
      model("vendor/sora-2", { chat: false }),
      model("openai/text-embedding-3-small", { tools: false, chat: false }),
      // An older agent omits the field; the model must stay reachable.
      model("google/gemini-3.8-flash"),
    ]);

    expect(picker.map((entry) => entry.id)).toEqual([
      "deepseek/deepseek-v4.1-flash-1017",
      "google/gemini-3.8-flash",
    ]);
  });
});

describe("starting model for a stored chat", () => {
  const offered = ["deepseek/deepseek-v4.1-flash-1017", "deepseek/deepseek-v4.1-flash-1017-free"];
  const free = "deepseek/deepseek-v4.1-flash-1017-free";

  it("keeps the last model after a successful turn", () => {
    expect(initialChatModel("deepseek/deepseek-v4.1-flash-1017", free, offered, false)).toBe(
      "deepseek/deepseek-v4.1-flash-1017",
    );
  });

  it("uses the provider default when retrying after a failed turn", () => {
    expect(initialChatModel("deepseek/deepseek-v4.1-flash-1017", free, offered, true)).toBe(free);
  });

  it("falls back when the stored model is no longer offered", () => {
    expect(initialChatModel("gone/model", free, offered, false)).toBe(free);
    expect(initialChatModel("gone/model", null, offered, false)).toBe("gone/model");
  });
});
