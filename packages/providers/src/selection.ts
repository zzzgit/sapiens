import type { SapiensConfig } from "@sapiens/config";
import { NoProviderConfiguredError, ProviderConfigError, UnknownModelError } from "./errors";
import { findModel } from "./registry";
import {
  PROVIDER_NAMES,
  type ModelInfo,
  type ModelRegistry,
  type ModelSelection,
  type ProviderName,
} from "./types";

export const PROVIDER_ENV_KEYS: Record<Exclude<ProviderName, "openai-compatible">, readonly string[]> = {
  anthropic: ["ANTHROPIC_API_KEY"],
  openai: ["OPENAI_API_KEY"],
  google: ["GOOGLE_GENERATIVE_AI_API_KEY", "GOOGLE_API_KEY"],
};

export function envValue(
  env: Record<string, string | undefined>,
  keys: readonly string[],
): string | undefined {
  for (const key of keys) {
    const value = env[key]?.trim();
    if (value) {
      return value;
    }
  }
  return undefined;
}

export function hasProviderCredentials(
  config: SapiensConfig,
  provider: ProviderName,
  env: Record<string, string | undefined>,
): boolean {
  const entry = config.provider[provider];
  if (provider === "openai-compatible") {
    return entry?.baseURL !== undefined;
  }
  if (entry?.apiKey !== undefined) {
    return true;
  }
  return envValue(env, PROVIDER_ENV_KEYS[provider]) !== undefined;
}

export function configuredProviders(
  config: SapiensConfig,
  env: Record<string, string | undefined> = process.env,
): ProviderName[] {
  return PROVIDER_NAMES.filter((provider) => hasProviderCredentials(config, provider, env));
}

export function getModelOrThrow(registry: ModelRegistry, ref: string): ModelInfo {
  const model = findModel(registry, ref);
  if (model === undefined) {
    throw new UnknownModelError(ref);
  }
  return model;
}

export interface SelectModelContext {
  config: SapiensConfig;
  env?: Record<string, string | undefined>;
}

export function selectModel(registry: ModelRegistry, context: SelectModelContext): ModelSelection {
  const env = context.env ?? process.env;

  if (context.config.model !== undefined) {
    return { kind: "model", model: getModelOrThrow(registry, context.config.model) };
  }

  const providers = configuredProviders(context.config, env);
  if (providers.length === 0) {
    throw new NoProviderConfiguredError();
  }

  if (providers.length === 1) {
    const provider = providers[0]!;
    const candidates = registry.models.filter((model) => model.provider === provider);
    const model = candidates.find((candidate) => candidate.default === true) ?? candidates[0];
    if (model === undefined) {
      throw new ProviderConfigError(
        `No models are registered for provider "${provider}". Add one to ~/.config/sapiens/models.json.`,
      );
    }
    return { kind: "model", model };
  }

  const candidates = registry.models.filter((model) => providers.includes(model.provider));
  if (candidates.length === 0) {
    throw new ProviderConfigError(
      `No models are registered for the configured providers (${providers.join(", ")}). Add one to ~/.config/sapiens/models.json.`,
    );
  }
  return { kind: "choice", candidates: [...candidates] };
}
