import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LanguageModelV4StreamPart, LanguageModelV4Usage } from "@ai-sdk/provider";
import { DEFAULT_PERMISSIONS, loadConfig, type SapiensConfig } from "@sapiens/config";
import { createToolRegistry, readTool, writeTool } from "@sapiens/tools";
import { MockLanguageModelV4, convertArrayToReadableStream } from "ai/test";
import {
  DOOM_LOOP_THRESHOLD,
  EventBus,
  PermissionEngine,
  runAgent,
  buildSystemPrompt,
  type AgentEvents,
  type AgentSteering,
} from "../src/index";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "sapiens-core-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function config(overrides: Partial<SapiensConfig> = {}): SapiensConfig {
  const { config: loaded } = loadConfig({
    cwd: makeTempDir(),
    env: {},
    globalPath: false,
    projectPath: false,
  });
  return { ...loaded, ...overrides };
}

function usage(input = 5, output = 3): LanguageModelV4Usage {
  return {
    inputTokens: { total: input, noCache: input, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: output, text: output, reasoning: 0 },
  };
}

function stream(parts: LanguageModelV4StreamPart[]) {
  return { stream: convertArrayToReadableStream(parts) };
}

function textResponse(text: string) {
  return stream([
    { type: "text-start", id: "text-1" },
    { type: "text-delta", id: "text-1", delta: text },
    { type: "text-end", id: "text-1" },
    { type: "finish", usage: usage(), finishReason: { unified: "stop", raw: "stop" } },
  ]);
}

function reasoningResponse(reasoning: string) {
  return stream([
    { type: "reasoning-start", id: "reasoning-1" },
    { type: "reasoning-delta", id: "reasoning-1", delta: reasoning },
    { type: "reasoning-end", id: "reasoning-1" },
    { type: "text-start", id: "text-1" },
    { type: "text-delta", id: "text-1", delta: "Answer" },
    { type: "text-end", id: "text-1" },
    { type: "finish", usage: usage(), finishReason: { unified: "stop", raw: "stop" } },
  ]);
}

function toolCallResponse(toolCallId: string, toolName: string, input: unknown) {
  return stream([
    {
      type: "tool-call",
      toolCallId,
      toolName,
      input: JSON.stringify(input),
    },
    { type: "finish", usage: usage(), finishReason: { unified: "tool-calls", raw: "tool_calls" } },
  ]);
}

function mockModel(responses: ReturnType<typeof textResponse>[]): MockLanguageModelV4 {
  return new MockLanguageModelV4({
    provider: "mock",
    modelId: "mock-model",
    doStream: responses,
  });
}

const modelInfo = {
  id: "mock/mock-model",
  provider: "anthropic" as const,
  model: "mock-model",
  contextWindow: 1000,
  supportsTools: true,
  supportsVision: false,
};

const ASK_OUTSIDE = { action: "external_directory", resource: "*", effect: "ask" } as const;

describe("runAgent", () => {
  test("streams text and returns the final answer", async () => {
    const cwd = makeTempDir();
    const events = new EventBus<AgentEvents>();
    const deltas: string[] = [];
    events.on("text.delta", ({ text }) => deltas.push(text));

    const result = await runAgent({
      prompt: "Say hello",
      model: mockModel([textResponse("Hello there")]),
      modelInfo,
      config: config(),
      tools: createToolRegistry([readTool]),
      cwd,
      events,
    });

    expect(result.stopReason).toBe("model");
    expect(result.text).toBe("Hello there");
    expect(result.steps).toBe(1);
    expect(deltas.join("")).toBe("Hello there");
    expect(result.usage.totalTokens).toBe(8);
  });

  test("requests reasoning for capable models and streams reasoning deltas", async () => {
    const cwd = makeTempDir();
    const events = new EventBus<AgentEvents>();
    const reasoning: string[] = [];
    events.on("reasoning.delta", ({ text }) => reasoning.push(text));
    const model = mockModel([reasoningResponse("thinking it through")]);

    const result = await runAgent({
      prompt: "Think",
      model,
      modelInfo: { ...modelInfo, supportsReasoning: true },
      config: config(),
      tools: createToolRegistry([readTool]),
      cwd,
      events,
    });

    expect(result.text).toBe("Answer");
    expect(reasoning.join("")).toBe("thinking it through");
    expect(model.doStreamCalls[0]?.reasoning).toBe("medium");
  });

  test("does not request reasoning for non-reasoning models unless configured", async () => {
    const cwd = makeTempDir();
    const plain = mockModel([textResponse("Hello")]);
    await runAgent({
      prompt: "Say hello",
      model: plain,
      modelInfo,
      config: config(),
      tools: createToolRegistry([readTool]),
      cwd,
    });
    expect(plain.doStreamCalls[0]?.reasoning).toBeUndefined();

    const forced = mockModel([textResponse("Hello")]);
    await runAgent({
      prompt: "Say hello",
      model: forced,
      modelInfo,
      config: config({ reasoning: "low" }),
      tools: createToolRegistry([readTool]),
      cwd,
    });
    expect(forced.doStreamCalls[0]?.reasoning).toBe("low");
  });

  test("executes read tools and feeds results back to the model", async () => {
    const cwd = makeTempDir();
    writeFileSync(join(cwd, "notes.txt"), "alpha\n", "utf8");

    const events = new EventBus<AgentEvents>();
    const toolEvents: string[] = [];
    events.on("tool.start", ({ name }) => toolEvents.push(`start:${name}`));
    events.on("tool.end", ({ name, output, isError }) =>
      toolEvents.push(`end:${name}:${isError}:${output.includes("1| alpha")}`),
    );

    const result = await runAgent({
      prompt: "Read notes.txt",
      model: mockModel([
        toolCallResponse("call-1", "read", { path: "notes.txt" }),
        textResponse("The file contains alpha."),
      ]),
      modelInfo,
      config: config(),
      tools: createToolRegistry([readTool]),
      cwd,
      events,
    });

    expect(result.stopReason).toBe("model");
    expect(result.text).toBe("The file contains alpha.");
    expect(result.steps).toBe(2);
    expect(toolEvents).toEqual(["start:read", "end:read:false:true"]);
  });

  test("injects a steering message between tool steps", async () => {
    const cwd = makeTempDir();
    writeFileSync(join(cwd, "notes.txt"), "alpha\n", "utf8");
    const events = new EventBus<AgentEvents>();
    const delivered: { id: string; step: number }[] = [];
    events.on("steering.delivered", (event) => delivered.push(event));

    let steering: AgentSteering | undefined;
    events.on("tool.start", () => {
      void steering?.steer({ id: "steer-1", prompt: "Use British spelling." });
    });

    const model = mockModel([
      toolCallResponse("call-1", "read", { path: "notes.txt" }),
      textResponse("Updated."),
    ]);
    const result = await runAgent({
      messages: [{ role: "user", content: "Read notes.txt" }],
      model,
      modelInfo,
      config: config(),
      tools: createToolRegistry([readTool]),
      cwd,
      events,
      onSteeringReady: (handle) => {
        steering = handle;
      },
    });

    expect(delivered).toEqual([{ id: "steer-1", step: 2 }]);
    expect(result.text).toBe("Updated.");
    const secondPrompt = model.doStreamCalls[1]?.prompt ?? [];
    expect(JSON.stringify(secondPrompt)).toContain("Use British spelling.");

    const context = result.context ?? [];
    const steerIndex = context.findIndex(
      (message) => message.role === "user" && message.content === "Use British spelling.",
    );
    const toolIndex = context.findIndex((message) => message.role === "tool");
    expect(steerIndex).toBeGreaterThan(toolIndex);
    expect(context.at(-1)?.role).toBe("assistant");
  });

  test("stops at the configured step limit", async () => {
    const cwd = makeTempDir();
    writeFileSync(join(cwd, "a.txt"), "a\n", "utf8");
    writeFileSync(join(cwd, "b.txt"), "b\n", "utf8");

    const result = await runAgent({
      prompt: "Keep reading",
      model: mockModel([
        toolCallResponse("call-1", "read", { path: "a.txt" }),
        toolCallResponse("call-2", "read", { path: "b.txt" }),
      ]),
      modelInfo,
      config: config({ limits: { maxSteps: 2 } }),
      tools: createToolRegistry([readTool]),
      cwd,
    });

    expect(result.stopReason).toBe("step-limit");
    expect(result.steps).toBe(2);
  });

  test("stops on repeated tool calls", async () => {
    const cwd = makeTempDir();
    writeFileSync(join(cwd, "a.txt"), "a\n", "utf8");
    const repeated = Array.from({ length: DOOM_LOOP_THRESHOLD }, (_, index) =>
      toolCallResponse(`call-${index}`, "read", { path: "a.txt" }),
    );

    const result = await runAgent({
      prompt: "Loop",
      model: mockModel(repeated),
      modelInfo,
      config: config({ limits: { maxSteps: 10 } }),
      tools: createToolRegistry([readTool]),
      cwd,
    });

    expect(result.stopReason).toBe("doom-loop");
    expect(result.steps).toBe(DOOM_LOOP_THRESHOLD);
  });

  test("accepts a message history and returns replayable response messages", async () => {
    const cwd = makeTempDir();
    const result = await runAgent({
      messages: [{ role: "user", content: "Say hello" }],
      model: mockModel([textResponse("Hello there")]),
      modelInfo,
      config: config(),
      tools: createToolRegistry([readTool]),
      cwd,
    });

    expect(result.text).toBe("Hello there");
    expect(result.messages?.some((message) => message.role === "assistant")).toBe(true);
  });

  test("requires exactly one of prompt or messages", async () => {
    const base = {
      model: mockModel([]),
      modelInfo,
      config: config(),
      tools: createToolRegistry([readTool]),
      cwd: makeTempDir(),
    };
    await expect(runAgent({ ...base, prompt: "hi", messages: [] })).rejects.toThrow(
      /exactly one/,
    );
    await expect(runAgent(base)).rejects.toThrow(/exactly one/);
  });

  test("denies outside-workspace edits without an approver", async () => {
    const cwd = makeTempDir();
    const outside = join(makeTempDir(), "outside.txt");
    const events = new EventBus<AgentEvents>();
    const permissionEvents: string[] = [];
    events.on("permission.request", ({ tool }) => permissionEvents.push(`request:${tool}`));
    events.on("permission.result", ({ approval }) => permissionEvents.push(`result:${approval}`));

    const result = await runAgent({
      prompt: "Write the file",
      model: mockModel([
        toolCallResponse("call-1", "write", { path: outside, content: "x" }),
        textResponse("I could not write it."),
      ]),
      modelInfo,
      config: config(),
      tools: createToolRegistry([writeTool]),
      cwd,
      events,
      permissions: new PermissionEngine({ rules: [...DEFAULT_PERMISSIONS, ASK_OUTSIDE], cwd }),
    });

    expect(result.text).toBe("I could not write it.");
    expect(existsSync(outside)).toBe(false);
    expect(permissionEvents).toEqual(["request:write", "result:reject"]);
  });

  test("asks for approval and runs the tool once approved", async () => {
    const cwd = makeTempDir();
    const outside = join(makeTempDir(), "outside.txt");
    const events = new EventBus<AgentEvents>();
    const permissionEvents: string[] = [];
    events.on("permission.request", ({ action }) => permissionEvents.push(`request:${action}`));
    events.on("permission.result", ({ approval }) => permissionEvents.push(`result:${approval}`));
    const approvals: string[] = [];
    const permissions = new PermissionEngine({ rules: [...DEFAULT_PERMISSIONS, ASK_OUTSIDE], cwd });
    events.on("permission.request", (event) => {
      approvals.push(event.resources.join(" "));
      permissions.reply(event.id, "once");
    });

    const result = await runAgent({
      prompt: "Write the file",
      model: mockModel([
        toolCallResponse("call-1", "write", { path: outside, content: "approved" }),
        textResponse("Done."),
      ]),
      modelInfo,
      config: config(),
      tools: createToolRegistry([writeTool]),
      cwd,
      events,
      permissions,
      interactive: true,
    });

    expect(result.text).toBe("Done.");
    expect(existsSync(outside)).toBe(true);
    expect(approvals).toEqual([outside]);
    expect(permissionEvents).toEqual(["request:edit", "result:once"]);
  });

  test("runs workspace edits without prompting", async () => {
    const cwd = makeTempDir();
    const target = join(cwd, "inside.txt");
    const events = new EventBus<AgentEvents>();
    const approvals: string[] = [];
    events.on("permission.request", (event) => approvals.push(event.resources.join(" ")));

    const result = await runAgent({
      prompt: "Write the file",
      model: mockModel([
        toolCallResponse("call-1", "write", { path: "inside.txt", content: "hello" }),
        textResponse("Done."),
      ]),
      modelInfo,
      config: config(),
      tools: createToolRegistry([writeTool]),
      cwd,
      events,
      permissions: new PermissionEngine({ rules: [...DEFAULT_PERMISSIONS], cwd }),
      interactive: true,
    });

    expect(result.text).toBe("Done.");
    expect(existsSync(target)).toBe(true);
    expect(approvals).toEqual([]);
  });

  test("reports aborts", async () => {
    const cwd = makeTempDir();
    const controller = new AbortController();
    controller.abort();

    const result = await runAgent({
      prompt: "Never runs",
      model: mockModel([textResponse("unused")]),
      modelInfo,
      config: config(),
      tools: createToolRegistry([readTool]),
      cwd,
      signal: controller.signal,
    });

    expect(result.stopReason).toBe("aborted");
  });
});

describe("buildSystemPrompt", () => {
  test("describes the act tools and permission posture", () => {
    const prompt = buildSystemPrompt({
      cwd: "/work",
      modelId: "mock/mock-model",
      tools: [readTool, writeTool],
      platform: "test",
    });

    expect(prompt).toContain("modify the workspace");
    expect(prompt).toContain("/work");
    expect(prompt).toContain("- read:");
    expect(prompt).toContain("- write:");
    expect(prompt).toContain("approval");
  });

  test("injects project instructions when provided", () => {
    const prompt = buildSystemPrompt({
      cwd: "/work",
      modelId: "mock/mock-model",
      tools: [readTool],
      platform: "test",
      instructions: "Use tabs and run bun test.",
    });

    expect(prompt).toContain("<project-instructions>");
    expect(prompt).toContain("Use tabs and run bun test.");
    expect(prompt).toContain("</project-instructions>");
  });

  test("teaches the agent to maintain durable AGENTS.md memory", () => {
    const prompt = buildSystemPrompt({
      cwd: "/work",
      modelId: "mock/mock-model",
      tools: [readTool],
      platform: "test",
    });

    expect(prompt).toContain("Maintain AGENTS.md as durable repository memory");
    expect(prompt).toContain("non-obvious, repo-specific trap");
    expect(prompt).toContain("Never store secrets");
    expect(prompt).toContain("agent memory, not project documentation");
    expect(prompt).toContain("while doing ordinary documentation");
  });

  test("omits the instructions block when none are provided", () => {
    const prompt = buildSystemPrompt({
      cwd: "/work",
      modelId: "mock/mock-model",
      tools: [readTool],
      platform: "test",
    });

    expect(prompt).not.toContain("<project-instructions>");
  });
});
