import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ModelInfo } from "@sapiens/providers";
import { CliUsageError, parseCliArgs } from "../src/args";
import { runCli, type CliIO } from "../src/main";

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
    chooseModel?: (candidates: readonly ModelInfo[]) => Promise<ModelInfo | undefined>;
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
    env: { XDG_CONFIG_HOME: join(cwd, ".config"), ...options.env },
    cwd,
  };
  if (options.chooseModel !== undefined) {
    io.chooseModel = options.chooseModel;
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
    expect(parseCliArgs([]).command).toBe("help");
  });

  test("rejects missing prompts, unknown commands, and unknown flags", () => {
    expect(() => parseCliArgs(["run"])).toThrow(CliUsageError);
    expect(() => parseCliArgs(["explain"])).toThrow(/Unknown command/);
    expect(() => parseCliArgs(["run", "hi", "--nope"])).toThrow(CliUsageError);
  });
});

describe("runCli", () => {
  test("prints help and version", async () => {
    const help = memoryIo();
    expect(await runCli(["--help"], help.io)).toBe(0);
    expect(help.stdout()).toContain("Usage:");

    const version = memoryIo();
    expect(await runCli(["--version"], version.io)).toBe(0);
    expect(version.stdout()).toBe("sapiens 0.1.0\n");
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

  test("rejects flags that land in later milestones", async () => {
    const json = memoryIo({ env: { ANTHROPIC_API_KEY: "x" } });
    expect(await runCli(["run", "hello", "--json"], json.io)).toBe(1);
    expect(json.stderr()).toContain("M4");

    const session = memoryIo({ env: { ANTHROPIC_API_KEY: "x" } });
    expect(await runCli(["run", "hello", "--continue"], session.io)).toBe(1);
    expect(session.stderr()).toContain("M3");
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
