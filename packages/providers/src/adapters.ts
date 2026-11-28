import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import type { ProviderEntry, SapiensConfig } from "@sapiens/config";
import type { LanguageModel } from "ai";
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

function providerOptions(
  entry: ProviderEntry | undefined,
  baseURLRequired: boolean,
): { baseURL?: string; headers?: Record<string, string> } {
  if (baseURLRequired && entry?.baseURL === undefined) {
    throw new ProviderConfigError(
      'The "openai-compatible" provider requires provider["openai-compatible"].baseURL.',
    );
  }
  const options: { baseURL?: string; headers?: Record<string, string> } = {};
  if (entry?.baseURL !== undefined) {
    options.baseURL = entry.baseURL;
  }
  if (entry?.headers !== undefined) {
    options.headers = entry.headers;
  }
  return options;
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
      return createAnthropic({ apiKey, ...providerOptions(entry, false) })(model.model);
    }
    case "openai": {
      const apiKey = entry?.apiKey ?? envValue(env, PROVIDER_ENV_KEYS.openai);
      if (apiKey === undefined) {
        throw new ProviderConfigError(
          "Missing OpenAI API key. Set OPENAI_API_KEY or provider.openai.apiKey.",
        );
      }
      return createOpenAI({ apiKey, ...providerOptions(entry, false) }).chat(model.model);
    }
    case "google": {
      const apiKey = entry?.apiKey ?? envValue(env, PROVIDER_ENV_KEYS.google);
      if (apiKey === undefined) {
        throw new ProviderConfigError(
          "Missing Google API key. Set GOOGLE_GENERATIVE_AI_API_KEY or provider.google.apiKey.",
        );
      }
      return createGoogleGenerativeAI({ apiKey, ...providerOptions(entry, false) })(model.model);
    }
    case "openai-compatible": {
      const baseURL = entry?.baseURL;
      if (baseURL === undefined) {
        throw new ProviderConfigError(
          'The "openai-compatible" provider requires provider["openai-compatible"].baseURL.',
        );
      }
      const apiKey = entry?.apiKey ?? (env.OPENAI_COMPATIBLE_API_KEY?.trim() || "not-needed");
      return createOpenAI({
        name: "openai-compatible",
        baseURL,
        apiKey,
        ...providerOptions(entry, true),
      }).chat(model.model);
    }
  }
}
