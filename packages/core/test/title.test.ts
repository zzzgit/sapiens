import { describe, expect, test } from "bun:test";
import type {
  LanguageModelV4GenerateResult,
  LanguageModelV4Usage,
} from "@ai-sdk/provider";
import { MockLanguageModelV4 } from "ai/test";
import { generateSessionTitle, TITLE_MAX_LENGTH } from "../src/index";

function usage(input = 5, output = 3): LanguageModelV4Usage {
  return {
    inputTokens: { total: input, noCache: input, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: output, text: output, reasoning: 0 },
  };
}

function generateResult(text: string): LanguageModelV4GenerateResult {
  return {
    content: [{ type: "text", text }],
    finishReason: { unified: "stop", raw: "stop" },
    usage: usage(),
    warnings: [],
  };
}

describe("generateSessionTitle", () => {
  test("returns a cleaned single-line title", async () => {
    const model = new MockLanguageModelV4({
      provider: "mock",
      modelId: "mock-model",
      doGenerate: generateResult(`  "Fix login bug"  `),
    });

    expect(await generateSessionTitle({ model, prompt: "fix the login bug" })).toBe(
      "Fix login bug",
    );
    expect(model.doGenerateCalls).toHaveLength(1);
  });

  test("truncates long titles and returns undefined for blank output", async () => {
    const longModel = new MockLanguageModelV4({
      provider: "mock",
      modelId: "mock-model",
      doGenerate: generateResult("x".repeat(TITLE_MAX_LENGTH + 20)),
    });
    expect((await generateSessionTitle({ model: longModel, prompt: "long" }))?.length).toBe(
      TITLE_MAX_LENGTH,
    );

    const blankModel = new MockLanguageModelV4({
      provider: "mock",
      modelId: "mock-model",
      doGenerate: generateResult("   "),
    });
    expect(await generateSessionTitle({ model: blankModel, prompt: "blank" })).toBeUndefined();
  });
});
