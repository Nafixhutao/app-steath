import { describe, expect, it } from "vitest";
import { assistantInstructions } from "@/lib/platform/assistant/instructions";
import { toolNames } from "@/lib/platform/assistant/tools";

/**
 * Some open-weight models answer "I am Claude" from their training data even
 * when the admin selected a different model. The system prompt must not leave
 * that identity claim open.
 */
describe("assistant instructions", () => {
  it("forbids a vendor identity and names the configured model", () => {
    const text = assistantInstructions(
      new Date("2026-12-01T00:00:00.000Z"),
      "deepseek/deepseek-v4.1-flash-1017-free",
    );

    expect(text).toContain("Never claim to be Claude, ChatGPT, Gemini");
    expect(text).toContain("deepseek/deepseek-v4.1-flash-1017-free");
    expect(text).toContain("2026-12-01T00:00:00.000Z");
  });

  it("omits the model id when the run does not carry one", () => {
    const text = assistantInstructions(new Date("2026-12-01T00:00:00.000Z"));

    expect(text).toContain("Never claim to be Claude");
    expect(text).not.toContain("configured this run to use the model id");
  });

  it("names every tool the agent can actually call", () => {
    const text = assistantInstructions(new Date("2026-12-01T00:00:00.000Z"));

    for (const name of toolNames()) {
      expect(text).toContain(`\`${name}\``);
    }
  });
});
