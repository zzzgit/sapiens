import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  LanguageModelV4GenerateResult,
  LanguageModelV4StreamPart,
  LanguageModelV4Usage,
} from "@ai-sdk/provider";
import { loadConfig } from "@sapiens/config";
import { createToolRegistry, readTool } from "@sapiens/tools";
import { MockLanguageModelV4, convertArrayToReadableStream } from "ai/test";
import {
  SUMMARY_MESSAGE_PREFIX,
  compactMessages,
  estimateMessagesTokens,
  IMAGE_TOKEN_ESTIMATE,
  messageText,
  planCompaction,
  pruneToolOutputs,
  runAgent,
  shouldCompact,
  userMessage,
  type AgentMessage,
  type AgentEvents,
  EventBus,
} from "../src/index";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "sapiens-compaction-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function config() {
  return loadConfig({ cwd: makeTempDir(), env: {}, globalPath: false, projectPath: false })
    .config;
}

function usage(input = 5, output = 3): LanguageModelV4Usage {
  return {
    inputTokens: { total: input, noCache: input, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: output, text: output, reasoning: 0 },
  };
}

function textStream(text: string) {
  return {
    stream: convertArrayToReadableStream<LanguageModelV4StreamPart>([
      { type: "text-start", id: "text-1" },
      { type: "text-delta", id: "text-1", delta: text },
      { type: "text-end", id: "text-1" },
      { type: "finish", usage: usage(), finishReason: { unified: "stop", raw: "stop" } },
    ]),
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

const modelInfo = {
  id: "mock/mock-model",
  provider: "anthropic" as const,
  model: "mock-model",
  contextWindow: 1000,
  supportsTools: true,
  supportsVision: false,
};

function longHistory(): AgentMessage[] {
  const messages: AgentMessage[] = [];
  for (let index = 0; index < 40; index += 1) {
    messages.push({ role: "user", content: `Request ${index}: ${"detail ".repeat(12)}` });
    messages.push({ role: "assistant", content: `Answer ${index}: ${"result ".repeat(12)}` });
  }
  return messages;
}

describe("context estimates", () => {
  test("estimates tokens and applies the threshold", () => {
    const messages: AgentMessage[] = [{ role: "user", content: "x".repeat(400) }];
    expect(estimateMessagesTokens(messages)).toBeGreaterThanOrEqual(100);
    expect(shouldCompact(messages, 100, 0.85)).toBe(true);
    expect(shouldCompact(messages, 10_000, 0.85)).toBe(false);
  });

  test("counts attached images toward the context estimate", () => {
    const messages: AgentMessage[] = [
      userMessage("look", [{ mimeType: "image/png", data: "AAAA" }]),
    ];
    expect(messageText(messages[0]!)).toContain("[image]");
    expect(estimateMessagesTokens(messages)).toBeGreaterThanOrEqual(IMAGE_TOKEN_ESTIMATE);
  });

  test("prunes oversized tool output behind a reference", () => {
    const messages: AgentMessage[] = [
      {
        role: "assistant",
        content: [{ type: "tool-call", toolCallId: "1", toolName: "read", input: { path: "big" } }],
      },
      {
        role: "tool",
        content: [
          {
            type: "tool-result",
            toolCallId: "1",
            toolName: "read",
            output: { type: "text", value: "x".repeat(100) },
          },
        ],
      },
    ];

    const pruned = pruneToolOutputs(messages, 10);
    expect(pruned.prunedToolResults).toBe(1);
    const message = pruned.messages[1]!;
    expect(message.role).toBe("tool");
    if (message.role !== "tool") {
      throw new Error("expected a tool message");
    }
    const part = message.content[0]!;
    expect(part.type).toBe("tool-result");
    if (part.type === "tool-result" && part.output.type === "text") {
      expect(part.output.value).toContain("pruned tool output");
    }
  });

  test("plans a split that keeps recent messages and tool pairs", () => {
    const messages: AgentMessage[] = [
      { role: "user", content: "old request" },
      { role: "assistant", content: "old answer" },
      {
        role: "assistant",
        content: [{ type: "tool-call", toolCallId: "1", toolName: "read", input: { path: "a" } }],
      },
      {
        role: "tool",
        content: [
          {
            type: "tool-result",
            toolCallId: "1",
            toolName: "read",
            output: { type: "text", value: "file contents ".repeat(40) },
          },
        ],
      },
      { role: "user", content: "recent request" },
      { role: "assistant", content: "recent answer" },
    ];

    const plan = planCompaction(messages, 120, 0.3);
    expect(plan.older.length).toBeGreaterThan(0);
    expect(plan.recent.length).toBeGreaterThan(0);
    expect(plan.older.length + plan.recent.length).toBe(messages.length);
    expect(plan.recent[0]?.role).not.toBe("tool");
  });
});

describe("compactMessages", () => {
  test("leaves small conversations untouched", async () => {
    const model = new MockLanguageModelV4({ provider: "mock", modelId: "mock-model" });
    const messages: AgentMessage[] = [{ role: "user", content: "short" }];

    const result = await compactMessages({ messages, model, modelInfo });
    expect(result.changed).toBe(false);
    expect(result.compacted).toBe(false);
    expect(result.messages).toEqual(messages);
    expect(model.doGenerateCalls.length).toBe(0);
  });

  test("summarizes older turns and keeps the recent tail", async () => {
    const model = new MockLanguageModelV4({
      provider: "mock",
      modelId: "mock-model",
      doGenerate: generateResult("Earlier we inspected src/app.ts and ran bun test."),
    });
    const messages = longHistory();

    const result = await compactMessages({ messages, model, modelInfo });
    expect(result.compacted).toBe(true);
    expect(result.summarizedMessages).toBeGreaterThan(0);
    expect(result.afterTokens).toBeLessThan(result.beforeTokens);
    expect(model.doGenerateCalls.length).toBe(1);
    expect(result.messages[0]?.role).toBe("user");
    expect((result.messages[0]?.content as string).startsWith(SUMMARY_MESSAGE_PREFIX)).toBe(true);
    expect(result.messages.length).toBeLessThan(messages.length);
  });

  test("falls back to pruned messages when summarization fails", async () => {
    const model = new MockLanguageModelV4({
      provider: "mock",
      modelId: "mock-model",
      doGenerate: () => {
        throw new Error("summary failed");
      },
    });

    const result = await compactMessages({ messages: longHistory(), model, modelInfo });
    expect(result.compacted).toBe(false);
    expect(result.error).toContain("summary failed");
  });
});

describe("runAgent compaction", () => {
  test("compacts before streaming and returns the new context", async () => {
    const model = new MockLanguageModelV4({
      provider: "mock",
      modelId: "mock-model",
      doGenerate: generateResult("Earlier: the parser was fixed and tests pass."),
      doStream: [textStream("Continuing from here.")],
    });
    const events = new EventBus<AgentEvents>();
    const compactionEvents: Array<{ summarizedMessages: number }> = [];
    events.on("compaction", (event) => compactionEvents.push(event));

    const result = await runAgent({
      messages: longHistory(),
      model,
      modelInfo,
      config: config(),
      tools: createToolRegistry([readTool]),
      cwd: makeTempDir(),
      events,
    });

    expect(result.text).toBe("Continuing from here.");
    expect(result.context).toBeDefined();
    expect((result.context![0]?.content as string).startsWith(SUMMARY_MESSAGE_PREFIX)).toBe(true);
    expect(result.context!.some((message) => message.role === "assistant")).toBe(true);
    expect(compactionEvents.length).toBe(1);
    expect(compactionEvents[0]!.summarizedMessages).toBeGreaterThan(0);
    expect(model.doGenerateCalls.length).toBe(1);
  });
});
