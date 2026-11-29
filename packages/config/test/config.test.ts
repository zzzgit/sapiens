import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ConfigError,
  DEFAULT_PERMISSIONS,
  loadConfig,
  parseConfigText,
  persistModelChoice,
  readConfigFile,
  type RawConfig,
} from "../src/index";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "sapiens-config-"));
  tempDirs.push(dir);
  return dir;
}

function writeJsonc(path: string, contents: string): void {
  writeFileSync(path, contents, "utf8");
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("loadConfig", () => {
  test("returns code defaults when no files, env, or flags are present", () => {
    const cwd = makeTempDir();
    const { config, sources } = loadConfig({
      cwd,
      env: {},
      globalPath: false,
      projectPath: false,
    });

    expect(config.model).toBeUndefined();
    expect(config.limits).toEqual({ maxSteps: 25 });
    expect(config.permissions).toEqual(DEFAULT_PERMISSIONS.map((rule) => ({ ...rule })));
    expect(config.provider).toEqual({});
    expect(config.tools).toEqual({});
    expect(sources).toEqual([{ kind: "defaults" }]);
  });

  test("layers defaults, global, project, env, and flags in order", () => {
    const dir = makeTempDir();
    const globalPath = join(dir, "global.jsonc");
    const projectPath = join(dir, "sapiens.jsonc");

    writeJsonc(
      globalPath,
      `{
        // global config
        "model": "anthropic/claude-sonnet-4",
        "provider": { "anthropic": { "headers": { "x-global": "1" } } },
        "permissions": [{ "action": "read", "resource": "*.env", "effect": "ask" }],
        "limits": { "maxSteps": 10, "maxTokens": 1000 },
        "tools": { "webfetch": false },
      }`,
    );
    writeJsonc(
      projectPath,
      `{
        "provider": {
          "anthropic": {
            "baseURL": "https://example.test/v1",
            "headers": { "x-project": "2" },
          },
        },
        "permissions": [{ "action": "bash", "resource": "*", "effect": "ask" }],
        "limits": { "maxSteps": 5 },
        "tools": { "webfetch": true },
      }`,
    );

    const flags: RawConfig = {
      model: "openai/gpt-4.1",
      limits: { maxSteps: 3 },
      tools: { todo: false },
    };

    const { config, sources } = loadConfig({
      cwd: dir,
      env: {
        SAPIENS_MAX_TOKENS: "2000",
        SAPIENS_TOOLS: JSON.stringify({ todo: true }),
      },
      globalPath,
      projectPath,
      flags,
    });

    expect(config.model).toBe("openai/gpt-4.1");
    expect(config.limits).toEqual({ maxSteps: 3, maxTokens: 2000 });
    expect(config.tools).toEqual({ webfetch: true, todo: false });
    expect(config.provider.anthropic).toEqual({
      baseURL: "https://example.test/v1",
      headers: { "x-global": "1", "x-project": "2" },
    });
    expect(config.permissions).toEqual([
      ...DEFAULT_PERMISSIONS,
      { action: "read", resource: "*.env", effect: "ask" },
      { action: "bash", resource: "*", effect: "ask" },
    ]);
    expect(sources.map((source) => source.kind)).toEqual([
      "defaults",
      "global",
      "project",
      "env",
      "flags",
    ]);
  });

  test("resolves reasoning effort layers and provider reasoning tags", () => {
    const dir = makeTempDir();
    const globalPath = join(dir, "global.jsonc");
    writeJsonc(
      globalPath,
      `{
        "reasoning": "low",
        "provider": {
          "openai-compatible": {
            "baseURL": "http://localhost:1234/v1",
            "reasoningTag": "think",
          },
        },
      }`,
    );

    const { config } = loadConfig({
      cwd: dir,
      env: { SAPIENS_REASONING: "high" },
      globalPath,
      projectPath: false,
    });

    expect(config.reasoning).toBe("high");
    expect(config.provider["openai-compatible"]).toEqual({
      baseURL: "http://localhost:1234/v1",
      reasoningTag: "think",
    });
  });

  test("rejects an invalid reasoning effort from the environment", () => {
    expect(() =>
      loadConfig({
        cwd: makeTempDir(),
        env: { SAPIENS_REASONING: "turbo" },
        globalPath: false,
        projectPath: false,
      }),
    ).toThrow(/Invalid environment config/);
  });

  test("discovers the nearest sapiens.jsonc from a nested cwd", () => {
    const root = makeTempDir();
    const nested = join(root, "a", "b");
    mkdirSync(nested, { recursive: true });
    writeJsonc(join(root, "sapiens.jsonc"), `{ "model": "google/gemini-2.5-pro" }`);

    const { config, sources } = loadConfig({
      cwd: nested,
      env: {},
      globalPath: false,
    });

    expect(config.model).toBe("google/gemini-2.5-pro");
    expect(sources).toContainEqual({ kind: "project", path: join(root, "sapiens.jsonc") });
  });

  test("honors SAPIENS_CONFIG for the global path", () => {
    const dir = makeTempDir();
    const globalPath = join(dir, "custom.jsonc");
    writeJsonc(globalPath, `{ "limits": { "maxSteps": 7 } }`);

    const { config, sources } = loadConfig({
      cwd: dir,
      env: { SAPIENS_CONFIG: globalPath },
      projectPath: false,
    });

    expect(config.limits.maxSteps).toBe(7);
    expect(sources).toContainEqual({ kind: "global", path: globalPath });
  });
});

describe("config errors", () => {
  test("reports invalid JSONC with the file path", () => {
    expect(() => parseConfigText(`{ "model": }`, "/tmp/bad.jsonc")).toThrow(ConfigError);
    expect(() => parseConfigText(`{ "model": }`, "/tmp/bad.jsonc")).toThrow(/Invalid JSONC/);
  });

  test("reports schema violations with the failing path", () => {
    expect(() => parseConfigText(`{ "limits": { "maxSteps": 0 } }`, "/tmp/bad.jsonc")).toThrow(
      /limits\.maxSteps/,
    );
  });

  test("rejects unknown top-level keys", () => {
    expect(() => parseConfigText(`{ "unknown": true }`, "/tmp/bad.jsonc")).toThrow(ConfigError);
  });

  test("rejects invalid env values with a readable error", () => {
    const cwd = makeTempDir();
    expect(() =>
      loadConfig({ cwd, env: { SAPIENS_MAX_STEPS: "many" }, globalPath: false, projectPath: false }),
    ).toThrow(/SAPIENS_MAX_STEPS must be a positive integer/);
  });

  test("rejects invalid JSON in JSON env values", () => {
    const cwd = makeTempDir();
    expect(() =>
      loadConfig({
        cwd,
        env: { SAPIENS_PERMISSIONS: "not-json" },
        globalPath: false,
        projectPath: false,
      }),
    ).toThrow(/SAPIENS_PERMISSIONS must be valid JSON/);
  });
});

describe("sandbox config", () => {
  test("defaults to auto with network allowed", () => {
    const { config } = loadConfig({
      cwd: makeTempDir(),
      env: {},
      globalPath: false,
      projectPath: false,
    });

    expect(config.sandbox).toEqual({ mode: "auto", network: true });
  });

  test("merges sandbox layers and validates values", () => {
    const dir = makeTempDir();
    const globalPath = join(dir, "global.jsonc");
    const projectPath = join(dir, "sapiens.jsonc");
    writeJsonc(globalPath, `{ "sandbox": { "mode": "required" } }`);
    writeJsonc(projectPath, `{ "sandbox": { "network": false } }`);

    const { config } = loadConfig({ cwd: dir, env: {}, globalPath, projectPath });
    expect(config.sandbox).toEqual({ mode: "required", network: false });

    expect(() => parseConfigText(`{ "sandbox": { "mode": "bogus" } }`, "/tmp/bad.jsonc")).toThrow(
      ConfigError,
    );
  });
});

describe("persistModelChoice", () => {
  test("creates a 0600 global config with the chosen model", async () => {
    const dir = makeTempDir();
    const globalPath = join(dir, "nested", "config.jsonc");
    const savedPath = persistModelChoice("openai/gpt-4.1", {
      env: {},
      globalPath,
    });

    expect(savedPath).toBe(globalPath);
    expect(statSync(globalPath).mode & 0o777).toBe(0o600);
    expect(readConfigFile(globalPath).model).toBe("openai/gpt-4.1");
  });

  test("updates an existing JSONC file without dropping comments", () => {
    const dir = makeTempDir();
    const globalPath = join(dir, "config.jsonc");
    writeJsonc(
      globalPath,
      `// keep this comment
{
  "limits": { "maxSteps": 5 }
}`,
    );

    persistModelChoice("anthropic/claude-sonnet-4", { env: {}, globalPath });

    const text = readFileSync(globalPath, "utf8");
    expect(text).toContain("// keep this comment");
    expect(readConfigFile(globalPath)).toMatchObject({
      model: "anthropic/claude-sonnet-4",
      limits: { maxSteps: 5 },
    });
  });

  test("refuses to overwrite invalid config", () => {
    const dir = makeTempDir();
    const globalPath = join(dir, "config.jsonc");
    writeJsonc(globalPath, `{ "limits": }`);
    expect(() => persistModelChoice("openai/gpt-4.1", { env: {}, globalPath })).toThrow(ConfigError);
  });
});
