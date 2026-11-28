import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname } from "node:path";
import { applyEdits, modify } from "jsonc-parser";
import { ConfigError } from "./errors";
import { defaultGlobalConfigPath, parseConfigText } from "./loader";

export interface PersistModelChoiceOptions {
  env?: Record<string, string | undefined>;
  homeDir?: string;
  globalPath?: string;
}

export function resolveGlobalConfigPath(options: PersistModelChoiceOptions = {}): string {
  const env = options.env ?? process.env;
  const homeDir = options.homeDir ?? homedir();
  return options.globalPath ?? env.SAPIENS_CONFIG ?? defaultGlobalConfigPath(env, homeDir);
}

export function persistModelChoice(
  modelId: string,
  options: PersistModelChoiceOptions = {},
): string {
  const path = resolveGlobalConfigPath(options);
  const existing = existsSync(path) ? readFileSync(path, "utf8") : "";

  let updated: string;
  if (existing.trim() === "") {
    updated = `${JSON.stringify({ model: modelId }, null, 2)}\n`;
  } else {
    const edits = modify(existing, ["model"], modelId, {
      formattingOptions: { insertSpaces: true, tabSize: 2, eol: "\n" },
    });
    updated = applyEdits(existing, edits);
  }

  parseConfigText(updated, path);

  try {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const temporaryPath = `${path}.${process.pid}.tmp`;
    writeFileSync(temporaryPath, updated, { mode: 0o600 });
    chmodSync(temporaryPath, 0o600);
    renameSync(temporaryPath, path);
  } catch (cause) {
    throw new ConfigError(`Failed to save the model choice to ${path}`, { path, cause });
  }

  return path;
}
