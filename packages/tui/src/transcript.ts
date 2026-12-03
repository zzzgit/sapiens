import type { AgentMessage } from "@sapiens/core";
import { summarizeToolInput, toolPresentation } from "./format";
import { parseTodoInput, type TodoItem } from "./todos";
import type { TuiImageAttachment } from "./types";

export type ToolStatus = "running" | "ok" | "error";

export type TranscriptEntry =
  | {
      kind: "user";
      id: string;
      text: string;
      createdAt: number;
      images?: readonly TuiImageAttachment[];
    }
  | { kind: "assistant"; id: string; text: string }
  | { kind: "reasoning"; id: string; text: string }
  | {
      kind: "tool";
      id: string;
      callId: string;
      name: string;
      summary: string;
      title: string;
      detail?: string;
      status: ToolStatus;
      durationMs?: number;
      output?: string;
      isError: boolean;
      expanded: boolean;
      /** Full list from a `todo` call's input, so the sidebar can render it. */
      todos?: TodoItem[];
    }
  | { kind: "error"; id: string; message: string }
  | { kind: "notice"; id: string; message: string }
  | {
      kind: "footer";
      id: string;
      durationMs: number;
      tokens?: number;
      cost?: string;
      interrupted?: boolean;
    };

export interface TranscriptState {
  entries: TranscriptEntry[];
  nextId: number;
  currentAssistant?: string;
  currentReasoning?: string;
}

export type TranscriptEvent =
  | { type: "text.delta"; text: string }
  | { type: "reasoning.delta"; text: string }
  | { type: "tool.start"; id: string; name: string; input: unknown }
  | {
      type: "tool.end";
      id: string;
      name: string;
      output: string;
      durationMs: number;
      isError: boolean;
    }
  | { type: "error"; message: string; fatal: boolean }
  | { type: "notice"; message: string }
  | { type: "step.start"; step: number }
  | { type: "step.finish"; step: number; finishReason: string };

export function emptyTranscript(): TranscriptState {
  return { entries: [], nextId: 1 };
}

function nextId(state: TranscriptState, prefix: string): { id: string; state: TranscriptState } {
  return {
    id: `${prefix}${state.nextId}`,
    state: { ...state, nextId: state.nextId + 1 },
  };
}

function appendEntry(state: TranscriptState, entry: TranscriptEntry): TranscriptState {
  return { ...state, entries: [...state.entries, entry] };
}

export function appendUser(
  state: TranscriptState,
  text: string,
  createdAt: number = Date.now(),
  images: readonly TuiImageAttachment[] = [],
): TranscriptState {
  const generated = nextId(state, "user-");
  return appendEntry(
    { ...generated.state, currentAssistant: undefined, currentReasoning: undefined },
    {
      kind: "user",
      id: generated.id,
      text,
      createdAt,
      ...(images.length > 0 ? { images: [...images] } : {}),
    },
  );
}

export function appendNotice(state: TranscriptState, message: string): TranscriptState {
  const generated = nextId(state, "notice-");
  return appendEntry(generated.state, { kind: "notice", id: generated.id, message });
}

export function appendError(state: TranscriptState, message: string): TranscriptState {
  const generated = nextId(state, "error-");
  return appendEntry(generated.state, { kind: "error", id: generated.id, message });
}

export interface TurnFooterMeta {
  tokens?: number;
  cost?: string;
  interrupted?: boolean;
}

export function appendTurnFooter(
  state: TranscriptState,
  durationMs: number,
  meta: TurnFooterMeta = {},
): TranscriptState {
  const generated = nextId(state, "footer-");
  return appendEntry(generated.state, {
    kind: "footer",
    id: generated.id,
    durationMs,
    ...meta,
  });
}

function appendText(
  state: TranscriptState,
  entryId: string,
  kind: "assistant" | "reasoning",
  text: string,
): TranscriptState {
  return {
    ...state,
    entries: state.entries.map((entry) =>
      entry.id === entryId && entry.kind === kind ? { ...entry, text: entry.text + text } : entry,
    ),
  };
}

function startEntry(
  state: TranscriptState,
  kind: "assistant" | "reasoning",
  current: { assistant?: string; reasoning?: string },
): { state: TranscriptState; id: string } {
  const generated = nextId(state, kind === "assistant" ? "assistant-" : "reasoning-");
  const withEntry = appendEntry(generated.state, { kind, id: generated.id, text: "" });
  return {
    id: generated.id,
    state: {
      ...withEntry,
      currentAssistant: current.assistant,
      currentReasoning: current.reasoning,
    },
  };
}

export function applyTranscriptEvent(
  state: TranscriptState,
  event: TranscriptEvent,
): TranscriptState {
  switch (event.type) {
    case "step.start":
      return { ...state, currentAssistant: undefined, currentReasoning: undefined };
    case "step.finish":
      return state;
    case "text.delta": {
      if (event.text.length === 0) {
        return state;
      }
      if (state.currentAssistant === undefined) {
        const started = startEntry(state, "assistant", {
          reasoning: state.currentReasoning,
        });
        const withCurrent = { ...started.state, currentAssistant: started.id };
        return appendText(withCurrent, started.id, "assistant", event.text);
      }
      return appendText(state, state.currentAssistant, "assistant", event.text);
    }
    case "reasoning.delta": {
      if (event.text.length === 0) {
        return state;
      }
      if (state.currentReasoning === undefined) {
        const started = startEntry(state, "reasoning", {
          assistant: state.currentAssistant,
        });
        const withCurrent = { ...started.state, currentReasoning: started.id };
        return appendText(withCurrent, started.id, "reasoning", event.text);
      }
      return appendText(state, state.currentReasoning, "reasoning", event.text);
    }
    case "tool.start": {
      const generated = nextId(state, "tool-");
      const presentation = toolPresentation(event.name, event.input);
      const todos = event.name === "todo" ? parseTodoInput(event.input) : undefined;
      return appendEntry(
        { ...generated.state, currentAssistant: undefined, currentReasoning: undefined },
        {
          kind: "tool",
          id: generated.id,
          callId: event.id,
          name: event.name,
          summary: summarizeToolInput(event.input),
          title: presentation.title,
          ...(presentation.detail !== undefined ? { detail: presentation.detail } : {}),
          ...(todos !== undefined ? { todos } : {}),
          status: "running",
          isError: false,
          expanded: false,
        },
      );
    }
    case "tool.end": {
      let found = false;
      const entries = state.entries.map((entry) => {
        if (entry.kind !== "tool" || entry.callId !== event.id) {
          return entry;
        }
        found = true;
        return {
          ...entry,
          status: event.isError ? ("error" as const) : ("ok" as const),
          durationMs: event.durationMs,
          output: event.output,
          isError: event.isError,
        };
      });
      if (found) {
        return { ...state, entries };
      }
      const generated = nextId(state, "tool-");
      return appendEntry(generated.state, {
        kind: "tool",
        id: generated.id,
        callId: event.id,
        name: event.name,
        summary: "",
        title: event.name,
        status: event.isError ? "error" : "ok",
        durationMs: event.durationMs,
        output: event.output,
        isError: event.isError,
        expanded: false,
      });
    }
    case "error":
      return appendError(state, event.message);
    case "notice":
      return appendNotice(state, event.message);
    default:
      return state;
  }
}

export function finalizeAssistant(state: TranscriptState, text: string): TranscriptState {
  if (text.length === 0) {
    return state;
  }
  const last = state.entries[state.entries.length - 1];
  if (last?.kind === "assistant") {
    if (last.text === text) {
      return state;
    }
    return {
      ...state,
      entries: state.entries.map((entry) =>
        entry.id === last.id && entry.kind === "assistant" ? { ...entry, text } : entry,
      ),
    };
  }

  for (let index = state.entries.length - 1; index >= 0; index -= 1) {
    const entry = state.entries[index];
    if (entry?.kind === "assistant" && entry.text === text) {
      return state;
    }
  }

  const generated = nextId(state, "assistant-");
  return appendEntry(generated.state, { kind: "assistant", id: generated.id, text });
}

export function visibleAssistantHeaders(state: TranscriptState): ReadonlySet<string> {
  const ids = new Set<string>();
  let seen = false;
  for (const entry of state.entries) {
    if (entry.kind === "user") {
      seen = false;
      continue;
    }
    if (entry.kind !== "assistant") {
      continue;
    }
    if (!seen) {
      ids.add(entry.id);
      seen = true;
    }
  }
  return ids;
}

export function toggleAllTools(state: TranscriptState): TranscriptState {
  const tools = state.entries.filter((entry) => entry.kind === "tool");
  if (tools.length === 0) {
    return state;
  }
  const expand = tools.some((entry) => entry.kind === "tool" && !entry.expanded);
  return {
    ...state,
    entries: state.entries.map((entry) =>
      entry.kind === "tool" ? { ...entry, expanded: expand } : entry,
    ),
  };
}

export function hasAssistantText(state: TranscriptState): boolean {
  return state.entries.some((entry) => entry.kind === "assistant" && entry.text.length > 0);
}

interface UserContentSummary {
  text: string;
  images: TuiImageAttachment[];
}

function userContent(content: unknown): UserContentSummary {
  if (typeof content === "string") {
    return { text: content, images: [] };
  }
  if (!Array.isArray(content)) {
    return { text: "", images: [] };
  }

  const texts: string[] = [];
  const images: TuiImageAttachment[] = [];
  for (const part of content) {
    if (typeof part !== "object" || part === null) {
      continue;
    }
    const record = part as Record<string, unknown>;
    if (record.type === "text" && typeof record.text === "string") {
      texts.push(record.text);
    } else if (
      record.type === "file" &&
      typeof record.mediaType === "string" &&
      record.mediaType.startsWith("image/")
    ) {
      const data = record.data;
      if (typeof data !== "object" || data === null) {
        continue;
      }
      const dataRecord = data as Record<string, unknown>;
      if (dataRecord.type === "data" && typeof dataRecord.data === "string") {
        images.push({ mimeType: record.mediaType, data: dataRecord.data });
      }
    } else if (record.type === "image" && typeof record.image === "string") {
      images.push({
        mimeType: typeof record.mediaType === "string" ? record.mediaType : "image/png",
        data: record.image,
      });
    }
  }
  return { text: texts.join("\n"), images };
}

function toolOutputResult(output: unknown): { text: string; isError: boolean } {
  if (typeof output !== "object" || output === null) {
    return { text: "", isError: false };
  }
  const record = output as Record<string, unknown>;
  switch (record.type) {
    case "text":
      return { text: String(record.value ?? ""), isError: false };
    case "error-text":
      return { text: String(record.value ?? ""), isError: true };
    case "json":
      return { text: JSON.stringify(record.value), isError: false };
    case "error-json":
      return { text: JSON.stringify(record.value), isError: true };
    case "execution-denied":
      return {
        text: typeof record.reason === "string" ? record.reason : "",
        isError: true,
      };
    case "content": {
      const value = Array.isArray(record.value) ? record.value : [];
      const text = value
        .flatMap((part) => {
          if (typeof part !== "object" || part === null) {
            return [];
          }
          const item = part as Record<string, unknown>;
          return item.type === "text" && typeof item.text === "string" ? [item.text] : [];
        })
        .join("\n");
      return { text, isError: false };
    }
    default:
      return { text: JSON.stringify(output), isError: false };
  }
}

/** Rebuilds the transcript from a persisted session's model messages. */
export function transcriptFromMessages(messages: readonly AgentMessage[]): TranscriptState {
  let state = emptyTranscript();

  for (const message of messages) {
    switch (message.role) {
      case "user": {
        const { text, images } = userContent(message.content);
        if (text.length > 0 || images.length > 0) {
          state = appendUser(state, text, undefined, images);
        }
        break;
      }
      case "assistant": {
        state = applyTranscriptEvent(state, { type: "step.start", step: 0 });
        if (typeof message.content === "string") {
          state = applyTranscriptEvent(state, { type: "text.delta", text: message.content });
          break;
        }
        for (const part of message.content) {
          if (part.type === "text") {
            state = applyTranscriptEvent(state, { type: "text.delta", text: part.text });
          } else if (part.type === "reasoning") {
            state = applyTranscriptEvent(state, { type: "reasoning.delta", text: part.text });
          } else if (part.type === "tool-call") {
            state = applyTranscriptEvent(state, {
              type: "tool.start",
              id: part.toolCallId,
              name: part.toolName,
              input: part.input,
            });
          }
        }
        break;
      }
      case "tool": {
        for (const part of message.content) {
          if (part.type !== "tool-result") {
            continue;
          }
          const result = toolOutputResult(part.output);
          state = applyTranscriptEvent(state, {
            type: "tool.end",
            id: part.toolCallId,
            name: part.toolName,
            output: result.text,
            durationMs: 0,
            isError: result.isError,
          });
        }
        break;
      }
      default:
        break;
    }
  }

  return state;
}
