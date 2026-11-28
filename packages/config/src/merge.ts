import {
  DEFAULT_MAX_STEPS,
  DEFAULT_SANDBOX,
  type PermissionRule,
  type ProviderEntry,
  type RawConfig,
  type RawLimits,
  type ResolvedLimits,
  type ResolvedSandbox,
  type SapiensConfig,
} from "./schema";

function mergeProviderEntry(previous: ProviderEntry | undefined, next: ProviderEntry): ProviderEntry {
  const merged: ProviderEntry = {};
  const apiKey = next.apiKey ?? previous?.apiKey;
  const baseURL = next.baseURL ?? previous?.baseURL;
  const headers = { ...(previous?.headers ?? {}), ...(next.headers ?? {}) };

  if (apiKey !== undefined) {
    merged.apiKey = apiKey;
  }
  if (baseURL !== undefined) {
    merged.baseURL = baseURL;
  }
  if (Object.keys(headers).length > 0) {
    merged.headers = headers;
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

function mergeSandbox(previous: ResolvedSandbox, next: Partial<ResolvedSandbox>): ResolvedSandbox {
  return {
    mode: next.mode ?? previous.mode,
    network: next.network ?? previous.network,
  };
}

export function resolveConfigLayers(layers: readonly RawConfig[]): SapiensConfig {
  let model: string | undefined;
  let provider: Record<string, ProviderEntry> = {};
  let permissions: PermissionRule[] = [];
  let limits: ResolvedLimits = { maxSteps: DEFAULT_MAX_STEPS };
  let tools: Record<string, boolean> = {};
  let sandbox: ResolvedSandbox = { ...DEFAULT_SANDBOX };

  for (const layer of layers) {
    if (layer.model !== undefined) {
      model = layer.model;
    }
    if (layer.provider !== undefined) {
      provider = mergeProviders(provider, layer.provider);
    }
    if (layer.permissions !== undefined) {
      permissions = permissions.concat(layer.permissions);
    }
    if (layer.limits !== undefined) {
      limits = mergeLimits(limits, layer.limits);
    }
    if (layer.tools !== undefined) {
      tools = { ...tools, ...layer.tools };
    }
    if (layer.sandbox !== undefined) {
      sandbox = mergeSandbox(sandbox, layer.sandbox);
    }
  }

  const config: SapiensConfig = { provider, permissions, limits, tools, sandbox };
  if (model !== undefined) {
    config.model = model;
  }
  return config;
}
