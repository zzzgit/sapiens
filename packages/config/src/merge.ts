import {
  DEFAULT_MAX_STEPS,
  type PermissionRule,
  type PolicyStatement,
  type ProviderEntry,
  type RawConfig,
  type RawLimits,
  type ReasoningEffort,
  type ResolvedLimits,
  type SapiensConfig,
} from "./schema";

function mergeProviderEntry(previous: ProviderEntry | undefined, next: ProviderEntry): ProviderEntry {
  const merged: ProviderEntry = {};
  const apiKey = next.apiKey ?? previous?.apiKey;
  const baseURL = next.baseURL ?? previous?.baseURL;
  const headers = { ...(previous?.headers ?? {}), ...(next.headers ?? {}) };
  const reasoningTag = next.reasoningTag ?? previous?.reasoningTag;

  if (apiKey !== undefined) {
    merged.apiKey = apiKey;
  }
  if (baseURL !== undefined) {
    merged.baseURL = baseURL;
  }
  if (Object.keys(headers).length > 0) {
    merged.headers = headers;
  }
  if (reasoningTag !== undefined) {
    merged.reasoningTag = reasoningTag;
  }

  return merged;
}

function mergeProviders(
  previous: Record<string, ProviderEntry>,
  next: Record<string, ProviderEntry>,
): Record<string, ProviderEntry> {
  const merged: Record<string, ProviderEntry> = { ...previous };
  for (const [name, entry] of Object.entries(next)) {
    merged[name] = mergeProviderEntry(merged[name], entry);
  }
  return merged;
}

function mergeLimits(previous: ResolvedLimits, next: RawLimits): ResolvedLimits {
  return {
    maxSteps: next.maxSteps ?? previous.maxSteps,
    maxTokens: next.maxTokens ?? previous.maxTokens,
  };
}

export function resolveConfigLayers(layers: readonly RawConfig[]): SapiensConfig {
  let model: string | undefined;
  let reasoning: ReasoningEffort | undefined;
  let provider: Record<string, ProviderEntry> = {};
  let permissions: PermissionRule[] = [];
  let policies: PolicyStatement[] = [];
  let limits: ResolvedLimits = { maxSteps: DEFAULT_MAX_STEPS };
  let tools: Record<string, boolean> = {};
  let instructions = true;

  for (const layer of layers) {
    if (layer.model !== undefined) {
      model = layer.model;
    }
    if (layer.reasoning !== undefined) {
      reasoning = layer.reasoning;
    }
    if (layer.provider !== undefined) {
      provider = mergeProviders(provider, layer.provider);
    }
    if (layer.permissions !== undefined) {
      permissions = permissions.concat(layer.permissions);
    }
    if (layer.policies !== undefined) {
      policies = policies.concat(layer.policies);
    }
    if (layer.limits !== undefined) {
      limits = mergeLimits(limits, layer.limits);
    }
    if (layer.tools !== undefined) {
      tools = { ...tools, ...layer.tools };
    }
    if (layer.instructions !== undefined) {
      instructions = layer.instructions;
    }
  }

  const config: SapiensConfig = {
    provider,
    permissions,
    policies,
    limits,
    tools,
    instructions,
  };
  if (model !== undefined) {
    config.model = model;
  }
  if (reasoning !== undefined) {
    config.reasoning = reasoning;
  }
  return config;
}
