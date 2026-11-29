import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig, type SapiensConfig } from "@sapiens/config";
import {
  classifyProviderError,
  configuredProviders,
  createLanguageModel,
  findModel,
  loadModelRegistry,
  normalizeUsage,
  NoProviderConfiguredError,
  ProviderConfigError,
  selectModel,
  UnknownModelError,
  type ModelInfo,
  type ModelRegistry,
} from "../src/index";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "sapiens-providers-"));
  tempDirs.push(dir);
  return dir;
}

function baseConfig(overrides: Partial<SapiensConfig> = {}): SapiensConfig {
  const { config } = loadConfig({
    cwd: makeTempDir(),
    env: {},
    globalPath: false,
    projectPath: false,
  });
  return { ...config, ...overrides };
}

function registry(): ModelRegistry {
  return loadModelRegistry({ userPath: false, env: {} });
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("model registry", () => {
  test("loads the bundled registry with exactly one default", () => {
    const loaded = registry();
    expect(loaded.models.length).toBeGreaterThan(0);
    expect(loaded.defaultModelId).toBe("anthropic/claude-sonnet-4");
    expect(loaded.byId.get(loaded.defaultModelId)?.default).toBe(true);
    expect(loaded.byId.get("anthropic/claude-sonnet-4")?.supportsReasoning).toBe(true);
    expect(loaded.byId.get("openai/o4-mini")?.supportsReasoning).toBe(true);
    expect(loaded.byId.get("openai/gpt-4.1")?.supportsReasoning).toBeUndefined();
  });

  test("finds models by canonical id, wire id, and provider/wire ref", () => {
    const loaded = registry();
    expect(findModel(loaded, "anthropic/claude-sonnet-4")?.id).toBe("anthropic/claude-sonnet-4");
    expect(findModel(loaded, "claude-sonnet-4-20250514")?.id).toBe("anthropic/claude-sonnet-4");
    expect(findModel(loaded, "anthropic/claude-sonnet-4-20250514")?.id).toBe(
      "anthropic/claude-sonnet-4",
    );
    expect(findModel(loaded, "missing/model")).toBeUndefined();
  });

  test("user registry overrides merge into bundled entries and can switch the default", () => {
    const dir = makeTempDir();
    const userPath = join(dir, "models.json");
    writeFileSync(
      userPath,
      JSON.stringify({
        version: 1,
        models: [
          {
            id: "anthropic/claude-sonnet-4",
            provider: "anthropic",
            model: "claude-sonnet-4-20250514",
            contextWindow: 999,
            supportsTools: true,
            supportsVision: true,
            pricing: { inputPer1M: 1, outputPer1M: 2 },
          },
          {
            id: "openai/gpt-4.1",
            provider: "openai",
            model: "gpt-4.1",
            contextWindow: 1000,
            supportsTools: true,
            supportsVision: false,
            default: true,
          },
        ],
      }),
      "utf8",
    );

    const loaded = loadModelRegistry({ userPath, env: {} });
    expect(loaded.byId.get("anthropic/claude-sonnet-4")?.contextWindow).toBe(999);
    expect(loaded.byId.get("anthropic/claude-sonnet-4")?.default).toBe(false);
    expect(loaded.defaultModelId).toBe("openai/gpt-4.1");
  });

  test("rejects a registry with no default", () => {
    const dir = makeTempDir();
    const userPath = join(dir, "models.json");
    writeFileSync(
      userPath,
      JSON.stringify({
        version: 1,
        models: [
          {
            id: "anthropic/claude-sonnet-4",
            provider: "anthropic",
            model: "claude-sonnet-4-20250514",
            contextWindow: 200000,
            supportsTools: true,
            supportsVision: true,
            default: false,
          },
          {
            id: "anthropic/claude-opus-4",
            provider: "anthropic",
            model: "claude-opus-4-20250514",
            contextWindow: 200000,
            supportsTools: true,
            supportsVision: true,
            default: false,
          },
        ],
      }),
      "utf8",
    );

    expect(() => loadModelRegistry({ userPath, env: {} })).toThrow(/exactly one model/);
  });
});

describe("provider selection", () => {
  test("detects configured providers from env and config", () => {
    expect(configuredProviders(baseConfig(), { ANTHROPIC_API_KEY: "x" })).toEqual(["anthropic"]);
    expect(
      configuredProviders(baseConfig(), { ANTHROPIC_API_KEY: "x", OPENAI_API_KEY: "y" }),
    ).toEqual(["anthropic", "openai"]);
    expect(
      configuredProviders(
        baseConfig({
          provider: { "openai-compatible": { baseURL: "http://localhost:1234/v1" } },
        }),
        {},
      ),
    ).toEqual(["openai-compatible"]);
  });

  test("uses an explicit config model first", () => {
    const selection = selectModel(registry(), {
      config: baseConfig({ model: "openai/gpt-4.1" }),
      env: {},
    });
    expect(selection).toMatchObject({ kind: "model", model: { id: "openai/gpt-4.1" } });
  });

  test("uses the single configured provider's model", () => {
    const anthropic = selectModel(registry(), {
      config: baseConfig(),
      env: { ANTHROPIC_API_KEY: "x" },
    });
    expect(anthropic).toMatchObject({ kind: "model", model: { provider: "anthropic" } });

    const openai = selectModel(registry(), {
      config: baseConfig(),
      env: { OPENAI_API_KEY: "x" },
    });
    expect(openai).toMatchObject({ kind: "model", model: { id: "openai/gpt-4.1" } });
  });

  test("asks for a choice when multiple providers are configured", () => {
    const selection = selectModel(registry(), {
      config: baseConfig(),
      env: { ANTHROPIC_API_KEY: "x", OPENAI_API_KEY: "y" },
    });
    expect(selection.kind).toBe("choice");
    if (selection.kind === "choice") {
      const providers = new Set(selection.candidates.map((model) => model.provider));
      expect(providers).toEqual(new Set(["anthropic", "openai"]));
    }
  });

  test("fails clearly when nothing is configured or the model is unknown", () => {
    expect(() => selectModel(registry(), { config: baseConfig(), env: {} })).toThrow(
      NoProviderConfiguredError,
    );
    expect(() =>
      selectModel(registry(), { config: baseConfig({ model: "nope/nope" }), env: {} }),
    ).toThrow(UnknownModelError);
  });
});

describe("language model adapters", () => {
  test("creates Anthropic, OpenAI, and Google models from env keys", () => {
    const loaded = registry();
    const config = baseConfig();

    const anthropic = createLanguageModel(
      loaded.byId.get("anthropic/claude-sonnet-4")!,
      { config, env: { ANTHROPIC_API_KEY: "test" } },
    ) as unknown as { modelId: string };
    expect(anthropic.modelId).toBe("claude-sonnet-4-20250514");

    const openai = createLanguageModel(loaded.byId.get("openai/gpt-4.1")!, {
      config,
      env: { OPENAI_API_KEY: "test" },
    }) as unknown as { modelId: string };
    expect(openai.modelId).toBe("gpt-4.1");

    const google = createLanguageModel(loaded.byId.get("google/gemini-2.5-pro")!, {
      config,
      env: { GOOGLE_GENERATIVE_AI_API_KEY: "test" },
    }) as unknown as { modelId: string };
    expect(google.modelId).toBe("gemini-2.5-pro");
  });

  test("creates an OpenAI-compatible model from baseURL", () => {
    const info: ModelInfo = {
      id: "openai-compatible/local",
      provider: "openai-compatible",
      model: "local-model",
      contextWindow: 8192,
      supportsTools: true,
      supportsVision: false,
    };
    const config = baseConfig({
      provider: {
        "openai-compatible": {
          baseURL: "http://localhost:1234/v1",
          reasoningTag: "think",
        },
      },
    });
    const model = createLanguageModel(info, { config, env: {} }) as unknown as { modelId: string };
    expect(model.modelId).toBe("local-model");
  });

  test("fails clearly when credentials are missing", () => {
    const loaded = registry();
    expect(() =>
      createLanguageModel(loaded.byId.get("anthropic/claude-sonnet-4")!, {
        config: baseConfig(),
        env: {},
      }),
    ).toThrow(ProviderConfigError);

    expect(() =>
      createLanguageModel(
        {
          id: "openai-compatible/local",
          provider: "openai-compatible",
          model: "local-model",
          contextWindow: 8192,
          supportsTools: true,
          supportsVision: false,
        },
        { config: baseConfig(), env: {} },
      ),
    ).toThrow(/baseURL/);
  });
});

describe("usage and error normalization", () => {
  test("normalizes legacy and AI SDK v7 usage shapes", () => {
    expect(normalizeUsage({ promptTokens: 10, completionTokens: 5, totalTokens: 15 })).toEqual({
      inputTokens: 10,
      outputTokens: 5,
      totalTokens: 15,
      cachedInputTokens: 0,
      reasoningTokens: 0,
    });

    expect(
      normalizeUsage({
        inputTokens: 100,
        outputTokens: 20,
        totalTokens: 120,
        inputTokenDetails: { noCacheTokens: 60, cacheReadTokens: 40, cacheWriteTokens: 0 },
        outputTokenDetails: { textTokens: 13, reasoningTokens: 7 },
      }),
    ).toEqual({
      inputTokens: 100,
      outputTokens: 20,
      totalTokens: 120,
      cachedInputTokens: 40,
      reasoningTokens: 7,
    });

    expect(normalizeUsage(undefined)).toEqual({
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      cachedInputTokens: 0,
      reasoningTokens: 0,
    });
  });

  test("classifies provider errors", () => {
    expect(classifyProviderError({ statusCode: 401, message: "Unauthorized" })).toMatchObject({
      kind: "auth",
      retryable: false,
    });
    expect(classifyProviderError({ statusCode: 429, message: "Too many requests" })).toMatchObject({
      kind: "rate-limit",
      retryable: true,
    });
    expect(classifyProviderError(new Error("context length exceeded"))).toMatchObject({
      kind: "context-overflow",
      retryable: false,
    });
    expect(classifyProviderError(new Error("fetch failed"))).toMatchObject({
      kind: "network",
      retryable: true,
    });
    expect(classifyProviderError({ status: 400, message: "bad request" })).toMatchObject({
      kind: "invalid-request",
    });
    expect(classifyProviderError(new Error("mystery"))).toMatchObject({
      kind: "unknown",
      retryable: false,
    });
  });
});
