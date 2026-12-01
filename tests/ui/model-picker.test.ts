import { describe, expect, it } from "vitest";
import { modelVendor, pickerModelsOf } from "@/lib/admin/model-picker";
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

  it("prefills the search only when the model id has a vendor segment", () => {
    expect(modelVendor("deepseek/deepseek-v4.1-flash-1017")).toBe("deepseek");
    expect(modelVendor("gpt-4o-mini")).toBe("");
  });
});
