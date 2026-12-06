import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "@sapiens/config";
import {
  EventBus,
  FileSessionStore,
  readSessionMessages,
  readSessionTitle,
  type AgentEvents,
} from "@sapiens/core";
import type { ModelInfo } from "@sapiens/providers";
import type { TuiOptions } from "@sapiens/tui";
import { CliUsageError, parseCliArgs } from "../src/args";
import { attachJsonRenderer } from "../src/json";
import { runCli, type CliIO } from "../src/main";
import { attachPlainRenderer } from "../src/render";
import { InteractiveSession } from "../src/session";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "sapiens-cli-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

interface MemoryIo {
  io: CliIO;
  stdout(): string;
  stderr(): string;
}

function memoryIo(
  options: {
    env?: Record<string, string | undefined>;
    isTTY?: boolean;
    chooseModel?: (candidates: readonly ModelInfo[]) => Promise<ModelInfo | undefined>;
    launchTui?: (tui: TuiOptions) => Promise<void>;
  } = {},
): MemoryIo {
  const cwd = makeTempDir();
  let stdout = "";
  let stderr = "";
  const io: CliIO = {
    stdout: {
      write(chunk: string) {
        stdout += chunk;
      },
      isTTY: false,
    },
    stderr: {
      write(chunk: string) {
        stderr += chunk;
      },
      isTTY: false,
    },
    stdin: { isTTY: options.isTTY ?? false },
    env: {
      XDG_CONFIG_HOME: join(cwd, ".config"),
      SAPIENS_SESSIONS_DIR: join(cwd, ".sessions"),
      ...options.env,
    },
    cwd,
  };
  if (options.chooseModel !== undefined) {
    io.chooseModel = options.chooseModel;
  }
  if (options.launchTui !== undefined) {
    io.launchTui = options.launchTui;
  }
  return { io, stdout: () => stdout, stderr: () => stderr };
}

describe("parseCliArgs", () => {
  test("parses run flags", () => {
    const options = parseCliArgs(
      ["run", "explain", "this", "--model", "openai/gpt-4.1", "--provider", "openai", "--debug", "--cwd", "sub"],
      "/base",
    );
    expect(options).toMatchObject({
      command: "run",
      prompt: "explain this",
      model: "openai/gpt-4.1",
      provider: "openai",
      cwd: "/base/sub",
      debug: true,
    });
  });

  test("handles help and version", () => {
    expect(parseCliArgs(["--help"]).command).toBe("help");
    expect(parseCliArgs(["-v"]).command).toBe("version");
    expect(parseCliArgs([]).command).toBe("tui");
    expect(parseCliArgs(["--no-tui"]).command).toBe("help");
  });

  test("parses session and approval flags", () => {
    const resumed = parseCliArgs(["run", "hi", "--session", "abc123", "--yes"]);
    expect(resumed).toMatchObject({
      command: "run",
      session: "abc123",
      yes: true,
      continueSession: false,
    });

    const continued = parseCliArgs(["tui", "--continue"]);
    expect(continued).toMatchObject({ command: "tui", continueSession: true });
  });

  test("parses the json flag", () => {
    expect(parseCliArgs(["run", "hi", "--json"]).json).toBe(true);
    expect(parseCliArgs(["tui", "--json"]).json).toBe(true);
  });

  test("parses the tui command", () => {
    const options = parseCliArgs(["tui", "--model", "openai/gpt-4.1", "--cwd", "sub"], "/base");
    expect(options).toMatchObject({
      command: "tui",
      cwd: "/base/sub",
      model: "openai/gpt-4.1",
    });
  });

  test("rejects missing prompts, unknown commands, and unknown flags", () => {
    expect(() => parseCliArgs(["run"])).toThrow(CliUsageError);
    expect(() => parseCliArgs(["explain"])).toThrow(/Unknown command/);
    expect(() => parseCliArgs(["run", "hi", "--nope"])).toThrow(CliUsageError);
    expect(() => parseCliArgs(["tui", "hi"])).toThrow(/takes no prompt/);
    expect(() => parseCliArgs(["tui", "--no-tui"])).toThrow(/--no-tui/);
  });
});

describe("runCli", () => {
  test("prints help and version", async () => {
    const help = memoryIo();
    expect(await runCli(["--help"], help.io)).toBe(0);
    expect(help.stdout()).toContain("Usage:");

    const version = memoryIo();
    expect(await runCli(["--version"], version.io)).toBe(0);
    expect(version.stdout()).toBe("sapiens 0.2.1\n");
  });

  test("fails closed when no provider is configured", async () => {
    const testIo = memoryIo();
    expect(await runCli(["run", "hello"], testIo.io)).toBe(1);
    expect(testIo.stderr()).toContain("No provider is configured");
  });

  test("requires an explicit model when several providers are configured", async () => {
    const testIo = memoryIo({
      env: { ANTHROPIC_API_KEY: "x", OPENAI_API_KEY: "y" },
    });
    expect(await runCli(["run", "hello"], testIo.io)).toBe(1);
    expect(testIo.stderr()).toContain("Multiple providers are configured");
    expect(testIo.stderr()).toContain("anthropic/claude-sonnet-4");
  });

  test("accepts --json and still reports provider errors on stderr", async () => {
    const json = memoryIo();
    expect(await runCli(["run", "hello", "--json"], json.io)).toBe(1);
    expect(json.stderr()).toContain("No provider is configured");
    expect(json.stderr()).not.toContain("M4");
  });

  test("rejects unknown providers and model/provider conflicts", async () => {
    const unknown = memoryIo({ env: { ANTHROPIC_API_KEY: "x" } });
    expect(await runCli(["run", "hello", "--provider", "nope"], unknown.io)).toBe(1);
    expect(unknown.stderr()).toContain('Unknown provider "nope"');

    const conflict = memoryIo({ env: { ANTHROPIC_API_KEY: "x", OPENAI_API_KEY: "y" } });
    expect(
      await runCli(
        ["run", "hello", "--model", "anthropic/claude-sonnet-4", "--provider", "openai"],
        conflict.io,
      ),
    ).toBe(1);
    expect(conflict.stderr()).toContain("but --provider openai was requested");
  });

  test("launches the TUI through an injected launcher", async () => {
    let launched: TuiOptions | undefined;
    const testIo = memoryIo({
      env: { ANTHROPIC_API_KEY: "x" },
      isTTY: true,
      launchTui: async (tui) => {
        launched = tui;
      },
    });

    expect(await runCli([], testIo.io)).toBe(0);
    expect(launched).toBeDefined();
    expect(launched!.controller.model.id).toBe("anthropic/claude-sonnet-4");
    expect(launched!.controller.model.provider).toBe("anthropic");
    expect(launched!.controller.sessionId).toMatch(/^[0-9a-f-]{8}$/);
    expect(launched!.version).toBe("0.2.1");
  });

  test("resumes a requested session id in the TUI", async () => {
    let launched: TuiOptions | undefined;
    const testIo = memoryIo({
      env: { ANTHROPIC_API_KEY: "x" },
      isTTY: true,
      launchTui: async (tui) => {
        launched = tui;
      },
    });

    expect(await runCli(["tui", "--session", "abcd1234"], testIo.io)).toBe(0);
    expect(launched!.controller.sessionId).toBe("abcd1234");
  });

  test("refuses the TUI without a TTY", async () => {
    const testIo = memoryIo({ env: { ANTHROPIC_API_KEY: "x" } });
    expect(await runCli(["tui"], testIo.io)).toBe(1);
    expect(testIo.stderr()).toContain("requires a TTY");
  });

  test("refuses later-milestone flags for the TUI", async () => {
    const json = memoryIo({ isTTY: true, launchTui: async () => {} });
    expect(await runCli(["tui", "--json"], json.io)).toBe(1);
    expect(json.stderr()).toContain("only available with sapiens run");
  });
});

describe("JSON renderer", () => {
  test("mirrors EventBus events as NDJSON lines", () => {
    const events = new EventBus<AgentEvents>();
    let output = "";
    const renderer = attachJsonRenderer(events, {
      write(chunk: string) {
        output += chunk;
      },
    });

    events.emit("step.start", { step: 1 });
    events.emit("tool.start", { id: "call-1", name: "read", input: { path: "a.ts" } });
    events.emit("tool.end", {
      id: "call-1",
      name: "read",
      output: "contents",
      durationMs: 4,
      isError: false,
    });
    events.emit("usage", {
      inputTokens: 10,
      outputTokens: 2,
      totalTokens: 12,
      cachedInputTokens: 0,
      reasoningTokens: 0,
    });
    events.emit("turn.finish", {
      stopReason: "model",
      steps: 1,
      usage: {
        inputTokens: 10,
        outputTokens: 2,
        totalTokens: 12,
        cachedInputTokens: 0,
        reasoningTokens: 0,
      },
    });
    renderer.close();

    const lines = output.trim().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(lines.map((line) => line.type)).toEqual([
      "step.start",
      "tool.start",
      "tool.end",
      "usage",
      "turn.finish",
    ]);
    expect(lines[1]).toMatchObject({ name: "read", input: { path: "a.ts" } });
    expect(lines[4]).toMatchObject({ stopReason: "model", usage: { totalTokens: 12 } });
  });
});

describe("InteractiveSession", () => {
  test("newSession rotates the session id", () => {
    const cwd = makeTempDir();
    const env = {
      ANTHROPIC_API_KEY: "x",
      XDG_CONFIG_HOME: join(cwd, ".config"),
      SAPIENS_SESSIONS_DIR: join(cwd, ".sessions"),
    };
    const { config } = loadConfig({ cwd, env });
    const session = new InteractiveSession({
      config,
      modelInfo: {
        id: "anthropic/claude-sonnet-4",
        provider: "anthropic",
        model: "claude-sonnet-4",
        contextWindow: 200_000,
        supportsTools: true,
        supportsVision: true,
      },
      cwd,
      env,
    });
    const before = session.sessionId;

    session.newSession();

    expect(session.sessionId).not.toBe(before);
    expect(session.sessionId).toMatch(/^[0-9a-f-]{8}$/);
    expect(session.title).toBeUndefined();
  });

  test("lists only saved sessions from the current project", () => {
    const root = makeTempDir();
    const repo = join(root, "repo");
    const nested = join(repo, "packages", "app");
    const other = join(root, "other");
    mkdirSync(join(repo, ".git"), { recursive: true });
    mkdirSync(nested, { recursive: true });
    mkdirSync(join(other, ".git"), { recursive: true });
    const env = {
      ANTHROPIC_API_KEY: "x",
      XDG_CONFIG_HOME: join(root, ".config"),
      SAPIENS_SESSIONS_DIR: join(root, ".sessions"),
    };
    const nestedSession = new FileSessionStore({
      id: "nested123",
      env,
      cwd: nested,
      model: "anthropic/claude-sonnet-4",
      provider: "anthropic",
    });
    nestedSession.appendMessage({ role: "user", content: "nested question" });
    nestedSession.setTitle("Nested work");
    const otherSession = new FileSessionStore({
      id: "other123",
      env,
      cwd: other,
      model: "anthropic/claude-sonnet-4",
      provider: "anthropic",
    });
    otherSession.appendMessage({ role: "user", content: "other question" });
    otherSession.setTitle("Other work");

    const { config } = loadConfig({ cwd: nested, env });
    const session = new InteractiveSession({
      config,
      modelInfo: {
        id: "anthropic/claude-sonnet-4",
        provider: "anthropic",
        model: "claude-sonnet-4",
        contextWindow: 200_000,
        supportsTools: true,
        supportsVision: true,
      },
      cwd: nested,
      env,
    });

    expect(session.listSessions()).toEqual([
      {
        id: "nested123",
        updatedAt: expect.any(Number),
        createdAt: expect.any(String),
        cwd: nested,
        title: "Nested work",
      },
    ]);
  });

  test("lists saved sessions and resumes the chosen one", () => {
    const cwd = makeTempDir();
    const env = {
      ANTHROPIC_API_KEY: "x",
      XDG_CONFIG_HOME: join(cwd, ".config"),
      SAPIENS_SESSIONS_DIR: join(cwd, ".sessions"),
    };
    const saved = new FileSessionStore({
      id: "saved123",
      env,
      cwd,
      model: "anthropic/claude-sonnet-4",
      provider: "anthropic",
    });
    saved.appendMessage({ role: "user", content: "earlier question" });
    saved.appendMessage({ role: "assistant", content: "earlier answer" });
    saved.setTitle("Earlier work");

    const { config } = loadConfig({ cwd, env });
    const session = new InteractiveSession({
      config,
      modelInfo: {
        id: "anthropic/claude-sonnet-4",
        provider: "anthropic",
        model: "claude-sonnet-4",
        contextWindow: 200_000,
        supportsTools: true,
        supportsVision: true,
      },
      cwd,
      env,
    });

    expect(session.listSessions()).toEqual([
      {
        id: "saved123",
        updatedAt: expect.any(Number),
        createdAt: expect.any(String),
        cwd,
        title: "Earlier work",
      },
    ]);

    const snapshot = session.resumeSession("saved123");
    expect(session.sessionId).toBe("saved123");
    expect(session.title).toBe("Earlier work");
    expect(snapshot.title).toBe("Earlier work");
    expect(snapshot.messages).toEqual([
      { role: "user", content: "earlier question" },
      { role: "assistant", content: "earlier answer" },
    ]);
  });

  test("forkSession forks at a turn and drops the superseded source", () => {
    const cwd = makeTempDir();
    const env = {
      ANTHROPIC_API_KEY: "x",
      XDG_CONFIG_HOME: join(cwd, ".config"),
      SAPIENS_SESSIONS_DIR: join(cwd, ".sessions"),
    };
    const saved = new FileSessionStore({
      id: "parent12",
      env,
      cwd,
      model: "anthropic/claude-sonnet-4",
      provider: "anthropic",
    });
    saved.appendMessage({ role: "user", content: "earlier question" });
    saved.appendMessage({ role: "assistant", content: "earlier answer" });
    saved.appendMessage({ role: "user", content: "later question" });
    saved.appendMessage({ role: "assistant", content: "later answer" });
    saved.setTitle("Parent work");

    const { config } = loadConfig({ cwd, env });
    const session = new InteractiveSession({
      config,
      modelInfo: {
        id: "anthropic/claude-sonnet-4",
        provider: "anthropic",
        model: "claude-sonnet-4",
        contextWindow: 200_000,
        supportsTools: true,
        supportsVision: true,
      },
      cwd,
      env,
    });
    session.resumeSession("parent12");
    const previous = session.sessionId;

    expect(session.listForkTurns()).toEqual([
      { index: 1, retainMessages: 2, preview: "earlier question" },
      { index: 2, retainMessages: 4, preview: "later question" },
    ]);

    const snapshot = session.forkSession({ retainMessages: 2 });

    expect(snapshot.id).toBe(session.sessionId);
    expect(session.sessionId).not.toBe(previous);
    // Rewinding drops the turn the title named, so the continuation starts
    // untitled and names itself from where it goes next.
    expect(snapshot.title).toBeUndefined();
    expect(session.title).toBeUndefined();
    expect(readSessionTitle(snapshot.id, { env })).toBeUndefined();
    // The fork keeps the chosen turn and drops what followed it.
    expect(snapshot.messages).toEqual([
      { role: "user", content: "earlier question" },
      { role: "assistant", content: "earlier answer" },
    ]);
    expect(readSessionMessages(session.sessionId, { env })).toEqual([
      { role: "user", content: "earlier question" },
      { role: "assistant", content: "earlier answer" },
    ]);
    // The fork supersedes the source, so /sessions lists one row, not a nearly
    // identical duplicate.
    expect(session.listSessions().map((item) => item.id)).toEqual([snapshot.id]);
    expect(readSessionMessages("parent12", { env })).toEqual([]);
    expect(readSessionTitle("parent12", { env })).toBeUndefined();
  });

  test("renames and deletes saved sessions, rotating away from the active one", () => {
    const cwd = makeTempDir();
    const env = {
      ANTHROPIC_API_KEY: "x",
      XDG_CONFIG_HOME: join(cwd, ".config"),
      SAPIENS_SESSIONS_DIR: join(cwd, ".sessions"),
    };
    for (const id of ["first123", "second12"]) {
      const store = new FileSessionStore({
        id,
        env,
        cwd,
        model: "anthropic/claude-sonnet-4",
        provider: "anthropic",
      });
      store.appendMessage({ role: "user", content: `question ${id}` });
    }

    const { config } = loadConfig({ cwd, env });
    const session = new InteractiveSession({
      config,
      modelInfo: {
        id: "anthropic/claude-sonnet-4",
        provider: "anthropic",
        model: "claude-sonnet-4",
        contextWindow: 200_000,
        supportsTools: true,
        supportsVision: true,
      },
      cwd,
      env,
    });
    session.resumeSession("first123");

    session.renameSession("second12", "Second renamed");
    expect(session.listSessions().map((item) => item.title ?? item.id).sort()).toEqual([
      "Second renamed",
      "first123",
    ]);

    session.deleteSession("second12");
    expect(session.listSessions().map((item) => item.id)).toEqual(["first123"]);

    const previous = session.sessionId;
    session.deleteSession("first123");
    expect(session.sessionId).not.toBe(previous);
    expect(session.listSessions()).toEqual([]);
  });
});

describe("plain renderer", () => {
  test("prints permission request and result lines", () => {
    const events = new EventBus<AgentEvents>();
    let stderr = "";
    const renderer = attachPlainRenderer(events, {
      stdout: { write: () => undefined, isTTY: false },
      stderr: {
        write: (chunk: string) => {
          stderr += chunk;
        },
        isTTY: false,
      },
    });

    events.emit("permission.request", {
      id: "per_1",
      tool: "bash",
      action: "shell",
      resources: ["rm -rf build"],
      save: ["rm *"],
    });
    events.emit("permission.result", {
      id: "per_1",
      tool: "bash",
      action: "shell",
      resources: ["rm -rf build"],
      approval: "reject",
      approved: false,
    });

    expect(stderr).toContain("[permission] bash shell rm -rf build");
    expect(stderr).toContain("[permission] bash shell denied (reject) rm -rf build");
    renderer.finish({ text: "", steps: 0, usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, cachedInputTokens: 0, reasoningTokens: 0 }, stopReason: "model" });
  });
});

describe("cli entrypoint", () => {
  test("--help works through the real binary", async () => {
    const cliPath = join(import.meta.dir, "..", "src", "index.ts");
    const process = Bun.spawn({
      cmd: ["bun", cliPath, "--help"],
      stdout: "pipe",
      stderr: "pipe",
    });
    const stdout = await new Response(process.stdout).text();
    expect(await process.exited).toBe(0);
    expect(stdout).toContain("sapiens — a terminal coding agent");
  });
});
