import { describe, expect, test } from "bun:test";
import type {
  LanguageModelV4GenerateResult,
  LanguageModelV4Usage,
} from "@ai-sdk/provider";
import { MockLanguageModelV4 } from "ai/test";
import {
  buildTitlePrompt,
  generateSessionTitle,
  TITLE_MAX_LENGTH,
  TITLE_MESSAGE_LIMIT,
} from "../src/index";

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

  test("frames the opening message as text to name", async () => {
    const model = new MockLanguageModelV4({
      provider: "mock",
      modelId: "mock-model",
      doGenerate: generateResult("Fix login bug"),
    });

    await generateSessionTitle({ model, prompt: "fix the login bug" });

    expect(buildTitlePrompt("fix the login bug")).toBe(
      "Here is the first message of the conversation:\n\n<message>\nfix the login bug\n</message>\n\nReply with only the title.",
    );
    expect(JSON.stringify(model.doGenerateCalls[0]?.prompt)).toContain(
      "Reply with only the title.",
    );
  });

  test("asks for a different title when the conversation already has one", () => {
    const prompt = buildTitlePrompt("fix the login bug", "Fix login bug");

    expect(prompt).toContain("Current title: Fix login bug");
    expect(prompt).toContain("Reply with only a different title.");
    // An empty or whitespace-only current title is the same as having none.
    expect(buildTitlePrompt("fix the login bug", "  ")).toContain("Reply with only the title.");
  });

  test("bounds how much of the opening message reaches the model", () => {
    const prompt = buildTitlePrompt("x".repeat(TITLE_MESSAGE_LIMIT + 500));

    expect(prompt).toContain("x".repeat(TITLE_MESSAGE_LIMIT));
    expect(prompt).not.toContain("x".repeat(TITLE_MESSAGE_LIMIT + 1));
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
