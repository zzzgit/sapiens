import { ConfigError } from "./errors";
import { formatZodIssues } from "./format";
import { rawConfigSchema, type RawConfig } from "./schema";

const JSON_ENV_KEYS = [
  { env: "SAPIENS_PROVIDER", config: "provider" },
  { env: "SAPIENS_PERMISSIONS", config: "permissions" },
  { env: "SAPIENS_TOOLS", config: "tools" },
] as const;

export interface EnvConfigLayer {
  layer: RawConfig;
  present: string[];
}

function parsePositiveInt(name: string, value: string): number {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new ConfigError(`${name} must be a positive integer, got ${JSON.stringify(value)}`);
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new ConfigError(`${name} must be a positive integer, got ${JSON.stringify(value)}`);
  }
  return parsed;
}

function parseJsonEnv(name: string, value: string): unknown {
  try {
    return JSON.parse(value);
  } catch (cause) {
    throw new ConfigError(`${name} must be valid JSON`, { cause });
  }
}

export function configFromEnv(env: Record<string, string | undefined>): EnvConfigLayer {
  const candidate: Record<string, unknown> = {};
  const present: string[] = [];

  const model = env.SAPIENS_MODEL?.trim();
  if (model) {
    candidate.model = model;
    present.push("SAPIENS_MODEL");
  }

  const reasoning = env.SAPIENS_REASONING?.trim();
  if (reasoning) {
    candidate.reasoning = reasoning;
    present.push("SAPIENS_REASONING");
  }

  const limits: Record<string, number> = {};
  const maxSteps = env.SAPIENS_MAX_STEPS?.trim();
  if (maxSteps) {
    limits.maxSteps = parsePositiveInt("SAPIENS_MAX_STEPS", maxSteps);
    present.push("SAPIENS_MAX_STEPS");
  }
  const maxTokens = env.SAPIENS_MAX_TOKENS?.trim();
  if (maxTokens) {
    limits.maxTokens = parsePositiveInt("SAPIENS_MAX_TOKENS", maxTokens);
    present.push("SAPIENS_MAX_TOKENS");
  }
  if (Object.keys(limits).length > 0) {
    candidate.limits = limits;
  }

  for (const { env: envKey, config } of JSON_ENV_KEYS) {
    const raw = env[envKey]?.trim();
    if (raw) {
      candidate[config] = parseJsonEnv(envKey, raw);
      present.push(envKey);
    }
  }

  const parsed = rawConfigSchema.safeParse(candidate);
  if (!parsed.success) {
    throw new ConfigError(`Invalid environment config: ${formatZodIssues(parsed.error)}`, {
      cause: parsed.error,
    });
  }

  return { layer: parsed.data, present };
}
