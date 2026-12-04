import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { commandToken } from "./commands";

/** Keep the same ceiling as OpenCode so the history file stays small. */
export const MAX_PROMPT_HISTORY = 50;

/** Slash commands are actions, not prompts, so they stay out of prompt history. */
function isCommand(text: string): boolean {
  return commandToken(text) !== undefined;
}

export interface PromptHistoryOptions {
  env?: Record<string, string | undefined>;
  homeDir?: string;
  /** When false the history lives only in memory (tests and embedded use). */
  persist?: boolean;
  /** Seeds an in-memory history; ignored when `persist` is true. */
  entries?: readonly string[];
}

export interface PromptHistory {
  readonly entries: readonly string[];
  /** Records a submission and resets navigation back to the draft. */
  append(text: string): void;
  /** Returns the previous prompt, saving `currentText` as the draft. */
  previous(currentText: string): string | undefined;
  /** Returns the next prompt, restoring the draft once navigation reaches the end. */
  next(currentText: string): string | undefined;
  reset(): void;
}

export function resolvePromptHistoryPath(options: PromptHistoryOptions = {}): string {
  const env = options.env ?? process.env;
  const override = env.SAPIENS_PROMPT_HISTORY?.trim();
  if (override !== undefined && override.length > 0) {
    return override;
  }
  const dataHome = env.XDG_DATA_HOME?.trim();
  const homeDir = options.homeDir ?? homedir();
  const base = dataHome !== undefined && dataHome.length > 0 ? dataHome : join(homeDir, ".local", "share");
  return join(base, "sapiens", "prompt-history.jsonl");
}

/** Parses the JSONL file, skipping malformed or partially written lines. */
export function parsePromptHistory(text: string): string[] {
  const entries: string[] = [];
  for (const line of text.split("\n")) {
    if (line.trim().length === 0) {
      continue;
    }
    try {
      const value = JSON.parse(line) as unknown;
      if (value === null || typeof value !== "object") {
        continue;
      }
      const entry = value as Record<string, unknown>;
      if (typeof entry.text !== "string" || entry.text.trim().length === 0) {
        continue;
      }
      if (isCommand(entry.text)) {
        continue;
      }
      entries.push(entry.text);
    } catch {
      // A torn final line should not hide the entries written before it.
    }
  }
  return entries.slice(-MAX_PROMPT_HISTORY);
}

function loadEntries(path: string): string[] {
  try {
    return parsePromptHistory(readFileSync(path, "utf8"));
  } catch {
    return [];
  }
}

function writeEntries(path: string, entries: readonly string[]): void {
  try {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const body = entries.map((text) => JSON.stringify({ text })).join("\n");
    writeFileSync(path, body.length > 0 ? `${body}\n` : "", { mode: 0o600 });
  } catch {
    // History is best effort: a read-only home must not break the prompt.
  }
}

export function createPromptHistory(options: PromptHistoryOptions = {}): PromptHistory {
  const persist = options.persist !== false;
  const path = resolvePromptHistoryPath(options);
  let entries = persist
    ? loadEntries(path)
    : (options.entries ?? []).filter((text) => !isCommand(text)).slice(-MAX_PROMPT_HISTORY);
  let index = 0;
  let draft: string | undefined;

  // Rewrite on load so a torn line or an oversized legacy file self-heals.
  if (persist && entries.length > 0) {
    writeEntries(path, entries);
  }

  function move(direction: 1 | -1, currentText: string): string | undefined {
    const next = index + direction;
    if (next < -entries.length || next > 0) {
      return undefined;
    }
    // Stop navigating once the recalled prompt has been edited, so the arrow
    // key falls through to the textarea's normal cursor movement.
    if (index < 0 && currentText.length > 0 && entries.at(index) !== currentText) {
      return undefined;
    }
    if (index === 0) {
      draft = currentText;
    }
    index = next;
    if (next !== 0) {
      return entries.at(next);
    }
    const restored = draft;
    draft = undefined;
    return restored;
  }

  return {
    get entries() {
      return entries;
    },
    append(text: string): void {
      index = 0;
      draft = undefined;
      if (text.trim().length === 0 || entries.at(-1) === text) {
        return;
      }
      if (isCommand(text)) {
        return;
      }
      entries.push(text);
      const overflow = entries.length > MAX_PROMPT_HISTORY;
      if (overflow) {
        entries = entries.slice(-MAX_PROMPT_HISTORY);
      }
      if (!persist) {
        return;
      }
      if (overflow) {
        writeEntries(path, entries);
        return;
      }
      try {
        mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
        appendFileSync(path, `${JSON.stringify({ text })}\n`, { mode: 0o600 });
      } catch {
        // Ignore a failed append; the in-memory history still works.
      }
    },
    previous(currentText: string): string | undefined {
      return move(-1, currentText);
    },
    next(currentText: string): string | undefined {
      return move(1, currentText);
    },
    reset(): void {
      index = 0;
      draft = undefined;
    },
  };
}
