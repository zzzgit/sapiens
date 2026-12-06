export interface SlashCommand {
  name: string;
  description: string;
}

export const SLASH_COMMANDS: readonly SlashCommand[] = [
  { name: "help", description: "Show commands and key bindings" },
  { name: "new", description: "Start a new session" },
  { name: "fork", description: "Restart this conversation from an earlier turn" },
  { name: "sessions", description: "Switch to a saved session" },
  { name: "clear", description: "Clear the conversation view" },
  { name: "quit", description: "Exit sapiens" },
  { name: "exit", description: "Exit sapiens" },
];

/**
 * Returns the text after a leading `/` when the composer holds a bare command,
 * or `undefined` for normal prompts (including commands with arguments).
 */
export function commandToken(text: string): string | undefined {
  const trimmed = text.trimEnd();
  if (!trimmed.startsWith("/")) {
    return undefined;
  }
  if (/\s/.test(trimmed)) {
    return undefined;
  }
  return trimmed.slice(1);
}

function isSubsequence(haystack: string, needle: string): boolean {
  let cursor = 0;
  for (const char of needle) {
    cursor = haystack.indexOf(char, cursor);
    if (cursor === -1) {
      return false;
    }
    cursor += 1;
  }
  return true;
}

/**
 * Filters commands by the token typed after `/`. Prefix matches win; when none
 * match, a loose subsequence search keeps typo-tolerant matches available.
 */
export function matchSlashCommands(token: string): readonly SlashCommand[] {
  const needle = token.toLowerCase();
  if (needle.length === 0) {
    return SLASH_COMMANDS;
  }
  const prefixed: SlashCommand[] = [];
  const fuzzy: SlashCommand[] = [];
  for (const command of SLASH_COMMANDS) {
    const name = command.name.toLowerCase();
    if (name.startsWith(needle)) {
      prefixed.push(command);
    } else if (isSubsequence(name, needle)) {
      fuzzy.push(command);
    }
  }
  return prefixed.length > 0 ? prefixed : fuzzy;
}
