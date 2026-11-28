import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parse, printParseErrorCode, type ParseError } from "jsonc-parser";
import { configFromEnv } from "./env";
import { ConfigError } from "./errors";
import { formatZodIssues } from "./format";
import { resolveConfigLayers } from "./merge";
import { defaultRawConfig, rawConfigSchema, type RawConfig, type SapiensConfig } from "./schema";

export const PROJECT_CONFIG_FILENAME = "sapiens.jsonc";

export type ConfigSource =
  | { kind: "defaults" }
  | { kind: "global"; path: string }
  | { kind: "project"; path: string }
  | { kind: "env"; keys: string[] }
  | { kind: "flags" };

export interface LoadedConfig {
  config: SapiensConfig;
  sources: ConfigSource[];
}

export interface LoadConfigOptions {
  cwd?: string;
  env?: Record<string, string | undefined>;
  homeDir?: string;
  globalPath?: string | false;
  projectPath?: string | false;
  flags?: RawConfig;
}

export function defaultGlobalConfigPath(
  env: Record<string, string | undefined> = process.env,
  homeDir: string = homedir(),
): string {
  const configHome = env.XDG_CONFIG_HOME?.trim();
  const base = configHome ? configHome : join(homeDir, ".config");
  return join(base, "sapiens", "config.jsonc");
}

export function findProjectConfigPath(cwd: string): string | undefined {
  let directory = resolve(cwd);
  for (;;) {
    const candidate = join(directory, PROJECT_CONFIG_FILENAME);
    if (existsSync(candidate)) {
      return candidate;
    }
    const parent = dirname(directory);
    if (parent === directory) {
      return undefined;
    }
    directory = parent;
  }
}

export function parseConfigText(text: string, path: string): RawConfig {
  if (text.trim() === "") {
    return {};
  }

  const errors: ParseError[] = [];
  const data = parse(text, errors, { allowTrailingComma: true, disallowComments: false });
  const firstError = errors[0];
  if (firstError !== undefined) {
    throw new ConfigError(
      `Invalid JSONC in ${path}: ${printParseErrorCode(firstError.error)} at offset ${firstError.offset}`,
      { path },
    );
  }

  const parsed = rawConfigSchema.safeParse(data);
  if (!parsed.success) {
    throw new ConfigError(`Invalid config in ${path}: ${formatZodIssues(parsed.error)}`, {
      path,
      cause: parsed.error,
    });
  }
  return parsed.data;
}

export function readConfigFile(path: string): RawConfig {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (cause) {
    throw new ConfigError(`Failed to read config file ${path}`, { path, cause });
  }
  return parseConfigText(text, path);
}

function validateFlags(flags: RawConfig): RawConfig {
  const parsed = rawConfigSchema.safeParse(flags);
  if (!parsed.success) {
    throw new ConfigError(`Invalid CLI config flags: ${formatZodIssues(parsed.error)}`, {
      cause: parsed.error,
    });
  }
  return parsed.data;
}

export function loadConfig(options: LoadConfigOptions = {}): LoadedConfig {
  const cwd = resolve(options.cwd ?? process.cwd());
  const env = options.env ?? process.env;
  const homeDir = options.homeDir ?? homedir();

  const layers: RawConfig[] = [defaultRawConfig()];
  const sources: ConfigSource[] = [{ kind: "defaults" }];

  const configuredGlobalPath =
    options.globalPath === false
      ? undefined
      : (options.globalPath ?? env.SAPIENS_CONFIG ?? defaultGlobalConfigPath(env, homeDir));
  if (configuredGlobalPath !== undefined && existsSync(configuredGlobalPath)) {
    layers.push(readConfigFile(configuredGlobalPath));
    sources.push({ kind: "global", path: configuredGlobalPath });
  }

  const configuredProjectPath =
    options.projectPath === false
      ? undefined
      : (options.projectPath ?? findProjectConfigPath(cwd));
  if (configuredProjectPath !== undefined && existsSync(configuredProjectPath)) {
    layers.push(readConfigFile(configuredProjectPath));
    sources.push({ kind: "project", path: configuredProjectPath });
  }

  const envLayer = configFromEnv(env);
  if (envLayer.present.length > 0) {
    layers.push(envLayer.layer);
    sources.push({ kind: "env", keys: envLayer.present });
  }

  if (options.flags !== undefined) {
    layers.push(validateFlags(options.flags));
    sources.push({ kind: "flags" });
  }

  return { config: resolveConfigLayers(layers), sources };
}
