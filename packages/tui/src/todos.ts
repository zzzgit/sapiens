import type { TranscriptEntry } from "./transcript";

export const TODO_STATUSES = ["pending", "in_progress", "completed"] as const;

export type TodoStatus = (typeof TODO_STATUSES)[number];

export interface TodoItem {
  content: string;
  status: TodoStatus;
}

function isTodoStatus(value: unknown): value is TodoStatus {
  return typeof value === "string" && (TODO_STATUSES as readonly string[]).includes(value);
}

/**
 * The `todo` tool's input, reduced to what the sidebar renders. Returns
 * `undefined` when the input is not a todo payload so a malformed call cannot
 * blank the section.
 */
export function parseTodoInput(input: unknown): TodoItem[] | undefined {
  if (typeof input !== "object" || input === null) {
    return undefined;
  }
  const todos = (input as { todos?: unknown }).todos;
  if (!Array.isArray(todos)) {
    return undefined;
  }
  const items: TodoItem[] = [];
  for (const todo of todos) {
    if (typeof todo !== "object" || todo === null) {
      continue;
    }
    const { content, status } = todo as { content?: unknown; status?: unknown };
    if (typeof content !== "string" || content.length === 0) {
      continue;
    }
    items.push({ content, status: isTodoStatus(status) ? status : "pending" });
  }
  return items;
}

/** Markers match opencode's `TodoItem`, which differs from the tool's own output. */
export function todoMarker(status: TodoStatus): string {
  switch (status) {
    case "in_progress":
      return "[•]";
    case "completed":
      return "[✓]";
    default:
      return "[ ]";
  }
}

/** The list from the last successful `todo` call, or an empty list. */
export function collectTodos(entries: readonly TranscriptEntry[]): TodoItem[] {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (
      entry?.kind === "tool" &&
      entry.name === "todo" &&
      entry.status === "ok" &&
      entry.todos !== undefined
    ) {
      return entry.todos;
    }
  }
  return [];
}
