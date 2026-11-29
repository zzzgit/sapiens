import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { ProviderEntry, SapiensConfig } from "@sapiens/config";
import { extractReasoningMiddleware, wrapLanguageModel, type LanguageModel } from "ai";
import { ProviderConfigError } from "./errors";
import { envValue, PROVIDER_ENV_KEYS } from "./selection";
import type { ModelInfo } from "./types";

export interface CreateLanguageModelOptions {
  config: SapiensConfig;
  env?: Record<string, string | undefined>;
}

function providerEntry(config: SapiensConfig, name: string): ProviderEntry | undefined {
  return config.provider[name];
}

function providerOptions(entry: ProviderEntry | undefined): {
  baseURL?: string;
  headers?: Record<string, string>;
} {
  const options: { baseURL?: string; headers?: Record<string, string> } = {};
  if (entry?.baseURL !== undefined) {
    options.baseURL = entry.baseURL;
  }
  if (entry?.headers !== undefined) {
    options.headers = entry.headers;
  }
  return options;
}

function applyReasoningTag(
  model: Exclude<LanguageModel, string>,
  entry: ProviderEntry | undefined,
): LanguageModel {
  if (entry?.reasoningTag === undefined) {
    return model;
  }
  return wrapLanguageModel({
    model,
    middleware: extractReasoningMiddleware({ tagName: entry.reasoningTag }),
  });
}

export function createLanguageModel(
  model: ModelInfo,
  options: CreateLanguageModelOptions,
): LanguageModel {
  const env = options.env ?? process.env;
  const entry = providerEntry(options.config, model.provider);

  switch (model.provider) {
    case "anthropic": {
      const apiKey = entry?.apiKey ?? envValue(env, PROVIDER_ENV_KEYS.anthropic);
      if (apiKey === undefined) {
        throw new ProviderConfigError(
          "Missing Anthropic API key. Set ANTHROPIC_API_KEY or provider.anthropic.apiKey.",
        );
      }
      return applyReasoningTag(
        createAnthropic({ apiKey, ...providerOptions(entry) })(model.model),
        entry,
      );
    }
    case "openai": {
      const apiKey = entry?.apiKey ?? envValue(env, PROVIDER_ENV_KEYS.openai);
      if (apiKey === undefined) {
        throw new ProviderConfigError(
          "Missing OpenAI API key. Set OPENAI_API_KEY or provider.openai.apiKey.",
        );
      }
      const openai = createOpenAI({ apiKey, ...providerOptions(entry) });
      return applyReasoningTag(
        model.supportsReasoning === true ? openai(model.model) : openai.chat(model.model),
        entry,
      );
    }
    case "google": {
      const apiKey = entry?.apiKey ?? envValue(env, PROVIDER_ENV_KEYS.google);
      if (apiKey === undefined) {
        throw new ProviderConfigError(
          "Missing Google API key. Set GOOGLE_GENERATIVE_AI_API_KEY or provider.google.apiKey.",
        );
      }
      return applyReasoningTag(
        createGoogleGenerativeAI({ apiKey, ...providerOptions(entry) })(model.model),
        entry,
      );
    }
    case "openai-compatible": {
      const baseURL = entry?.baseURL;
      if (baseURL === undefined) {
        throw new ProviderConfigError(
          'The "openai-compatible" provider requires provider["openai-compatible"].baseURL.',
        );
      }
      const apiKey = entry?.apiKey ?? (env.OPENAI_COMPATIBLE_API_KEY?.trim() || "not-needed");
      return applyReasoningTag(
        createOpenAICompatible({
          name: "openai-compatible",
          apiKey,
          baseURL,
          ...(entry?.headers !== undefined ? { headers: entry.headers } : {}),
        })(model.model),
        entry,
      );
    }
  }
}
