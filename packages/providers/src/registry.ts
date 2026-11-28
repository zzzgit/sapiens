import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { defaultGlobalConfigPath, formatZodIssues } from "@sapiens/config";
import { ModelRegistryError } from "./errors";
import { modelRegistryFileSchema, type ModelRegistryFile } from "./schema";
import type { ModelInfo, ModelRegistry } from "./types";

export const BUNDLED_MODELS_PATH = new URL("../models.json", import.meta.url);

export interface LoadModelRegistryOptions {
  userPath?: string | false;
  env?: Record<string, string | undefined>;
  homeDir?: string;
}

export function defaultUserModelRegistryPath(
  env: Record<string, string | undefined> = process.env,
  homeDir: string = homedir(),
): string {
  return join(dirname(defaultGlobalConfigPath(env, homeDir)), "models.json");
}

function parseRegistry(text: string, path: string): ModelRegistryFile {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (cause) {
    throw new ModelRegistryError(`Invalid JSON in model registry ${path}`, { path, cause });
  }

  const parsed = modelRegistryFileSchema.safeParse(data);
  if (!parsed.success) {
    throw new ModelRegistryError(
      `Invalid model registry ${path}: ${formatZodIssues(parsed.error)}`,
      { path, cause: parsed.error },
    );
  }

  const seen = new Set<string>();
  for (const model of parsed.data.models) {
    if (seen.has(model.id)) {
      throw new ModelRegistryError(`Duplicate model id "${model.id}" in ${path}`, { path });
    }
    seen.add(model.id);
    if (!model.id.startsWith(`${model.provider}/`)) {
      throw new ModelRegistryError(
        `Model id "${model.id}" must start with "${model.provider}/" in ${path}`,
        { path },
      );
    }
  }

  return parsed.data;
}

function mergeModels(base: readonly ModelInfo[], overrides: readonly ModelInfo[]): ModelInfo[] {
  const merged = new Map<string, ModelInfo>();
  for (const model of base) {
    merged.set(model.id, model);
  }
  for (const model of overrides) {
    const previous = merged.get(model.id);
    merged.set(model.id, previous === undefined ? model : { ...previous, ...model });
  }

  let models = [...merged.values()];
  const overrideDefaults = overrides.filter((model) => model.default === true).map((model) => model.id);
  if (overrideDefaults.length > 1) {
    throw new ModelRegistryError(
      `Only one model may set "default": true; got ${overrideDefaults.join(", ")}`,
    );
  }
  if (overrideDefaults.length === 1) {
    models = models.map((model) =>
      model.default === true && !overrideDefaults.includes(model.id)
        ? { ...model, default: false }
        : model,
    );
  }
  return models;
}

function buildRegistry(models: readonly ModelInfo[], path: string): ModelRegistry {
  const defaults = models.filter((model) => model.default === true);
  if (defaults.length !== 1) {
    throw new ModelRegistryError(
      `Model registry ${path} must contain exactly one model with "default": true; found ${defaults.length}`,
      { path },
    );
  }
  const byId = new Map(models.map((model) => [model.id, model]));
  return {
    models,
    byId,
    defaultModelId: defaults[0]!.id,
  };
}

export function loadModelRegistry(options: LoadModelRegistryOptions = {}): ModelRegistry {
  const env = options.env ?? process.env;
  const bundledPath = BUNDLED_MODELS_PATH;
  const bundled = parseRegistry(readFileSync(bundledPath, "utf8"), String(bundledPath));

  const userPath =
    options.userPath === false
      ? undefined
      : (options.userPath ?? defaultUserModelRegistryPath(env, options.homeDir));

  let models: ModelInfo[] = [...bundled.models];
  if (userPath !== undefined && existsSync(userPath)) {
    const user = parseRegistry(readFileSync(userPath, "utf8"), userPath);
    models = mergeModels(models, user.models);
  }

  return buildRegistry(models, userPath ?? String(bundledPath));
}

export function findModel(registry: ModelRegistry, ref: string): ModelInfo | undefined {
  const direct = registry.byId.get(ref);
  if (direct !== undefined) {
    return direct;
  }

  const byWireName = registry.models.find((model) => model.model === ref);
  if (byWireName !== undefined) {
    return byWireName;
  }

  const separator = ref.indexOf("/");
  if (separator > 0) {
    const provider = ref.slice(0, separator);
    const wireName = ref.slice(separator + 1);
    return registry.models.find((model) => model.provider === provider && model.model === wireName);
  }

  return undefined;
}
