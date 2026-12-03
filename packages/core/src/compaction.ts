import type { ModelInfo } from "@sapiens/providers";
import { generateText, type LanguageModel } from "ai";
import type { AgentMessage } from "./types";

export const COMPACTION_THRESHOLD_RATIO = 0.85;
export const KEEP_RECENT_RATIO = 0.3;
export const PRUNE_TOOL_OUTPUT_CHARS = 20_000;
export const SUMMARY_MESSAGE_PREFIX = "[Context summary of earlier conversation]";
export const SUMMARY_MAX_INPUT_CHARS = 120_000;
/** Rough per-image cost used to budget context; providers charge far more than the label text. */
export const IMAGE_TOKEN_ESTIMATE = 1_000;
const SUMMARY_MIN_MESSAGE_CHARS = 500;

export const COMPACTION_SYSTEM_PROMPT = `You compact the conversation history of a terminal coding agent so work can continue without rereading everything.

Preserve, in compact form:
- File paths, symbols, and commands that matter.
- Decisions made and the reasons for them.
- Tests, builds, and commands that ran and their outcomes.
- Open tasks, next steps, and anything still in progress.
- User constraints, preferences, and corrections.

Do not invent details. If something is uncertain, say so. Return only the summary, with no preamble.`;

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value) ?? "";
  } catch {
    return String(value);
  }
}

function toolOutputText(output: unknown): string {
  if (typeof output === "string") {
    return output;
  }
  if (typeof output === "object" && output !== null) {
    const record = output as Record<string, unknown>;
    if (typeof record.value === "string") {
      return record.value;
    }
    return safeJson(record.value);
  }
  return String(output);
}

export function messageText(message: AgentMessage): string {
  if (message.role === "system") {
    return message.content;
  }
  if (typeof message.content === "string") {
    return message.content;
  }

  const parts: string[] = [];
  for (const part of message.content) {
    if (part.type === "text") {
      parts.push(part.text);
    } else if (part.type === "file") {
      parts.push(part.mediaType.startsWith("image/") ? "[image]" : `[file ${part.mediaType}]`);
    } else if (part.type === "image") {
      parts.push("[image]");
    } else if (part.type === "tool-call") {
      parts.push(`[tool-call ${part.toolName} ${safeJson(part.input)}]`);
    } else if (part.type === "tool-result") {
      parts.push(`[tool-result ${part.toolName}] ${toolOutputText(part.output)}`);
    } else if (part.type === "reasoning") {
      parts.push(`[reasoning] ${part.text}`);
    }
  }
  return parts.join("\n");
}

export function estimateTextTokens(text: string): number {
  if (text.length === 0) {
    return 0;
  }
  return Math.ceil(text.length / 4);
}

export function estimateMessageTokens(message: AgentMessage): number {
  let imageTokens = 0;
  if (typeof message.content !== "string") {
    for (const part of message.content) {
      if (part.type === "image" || (part.type === "file" && part.mediaType.startsWith("image/"))) {
        imageTokens += IMAGE_TOKEN_ESTIMATE;
      }
    }
  }
  return 4 + estimateTextTokens(messageText(message)) + imageTokens;
}

export function estimateMessagesTokens(messages: readonly AgentMessage[]): number {
  let total = 0;
  for (const message of messages) {
    total += estimateMessageTokens(message);
  }
  return total;
}

export function shouldCompact(
  messages: readonly AgentMessage[],
  contextWindow: number,
  thresholdRatio: number = COMPACTION_THRESHOLD_RATIO,
): boolean {
  if (contextWindow <= 0) {
    return false;
  }
  return estimateMessagesTokens(messages) >= contextWindow * thresholdRatio;
}

export interface PruneOutcome {
  messages: AgentMessage[];
  prunedToolResults: number;
}

export function pruneToolOutputs(
  messages: readonly AgentMessage[],
  maxChars: number = PRUNE_TOOL_OUTPUT_CHARS,
): PruneOutcome {
  let prunedToolResults = 0;
  const pruned = messages.map((message) => {
    if (message.role !== "tool") {
      return message;
    }
    const content = message.content.map((part) => {
      if (part.type !== "tool-result" || part.output.type !== "text") {
        return part;
      }
      if (part.output.value.length <= maxChars) {
        return part;
      }
      prunedToolResults += 1;
      return {
        ...part,
        output: {
          type: "text" as const,
          value: `[pruned tool output: ${part.output.value.length} characters omitted; re-run the tool or read the file again if needed]`,
        },
      };
    });
    return { ...message, content };
  });
  return { messages: pruned, prunedToolResults };
}

export interface CompactionPlan {
  pinned: AgentMessage[];
  older: AgentMessage[];
  recent: AgentMessage[];
  beforeTokens: number;
}

export function planCompaction(
  messages: readonly AgentMessage[],
  contextWindow: number,
  keepRatio: number = KEEP_RECENT_RATIO,
): CompactionPlan {
  const beforeTokens = estimateMessagesTokens(messages);
  let pinnedCount = 0;
  while (messages[pinnedCount]?.role === "system") {
    pinnedCount += 1;
  }

  const pinned = messages.slice(0, pinnedCount);
  const rest = messages.slice(pinnedCount);
  const keepBudget = Math.max(64, Math.floor(contextWindow * keepRatio));

  let index = rest.length;
  let tokens = 0;
  while (index > 0) {
    const nextTokens = estimateMessageTokens(rest[index - 1]!);
    if (tokens > 0 && tokens + nextTokens > keepBudget) {
      break;
    }
    tokens += nextTokens;
    index -= 1;
  }

  while (index > 0 && rest[index]?.role === "tool") {
    index -= 1;
  }
  if (index > 0 && rest[index]?.role === "assistant" && rest[index - 1]?.role === "user") {
    index -= 1;
  }

  return {
    pinned,
    older: rest.slice(0, index),
    recent: rest.slice(index),
    beforeTokens,
  };
}

export function renderConversationForSummary(
  messages: readonly AgentMessage[],
  maxChars: number = SUMMARY_MAX_INPUT_CHARS,
): string {
  if (messages.length === 0) {
    return "";
  }
  const perMessage = Math.max(SUMMARY_MIN_MESSAGE_CHARS, Math.floor(maxChars / messages.length));
  const lines: string[] = [];
  for (const message of messages) {
    let text = messageText(message);
    if (text.length > perMessage) {
      text = `${text.slice(0, perMessage)}… [truncated]`;
    }
    lines.push(`### ${message.role}\n${text}`);
  }
  const transcript = lines.join("\n\n");
  if (transcript.length <= maxChars) {
    return transcript;
  }
  return `${transcript.slice(0, maxChars)}\n… [truncated]`;
}

export interface CompactMessagesOptions {
  messages: readonly AgentMessage[];
  model: LanguageModel;
  modelInfo: ModelInfo;
  signal?: AbortSignal;
  thresholdRatio?: number;
  keepRatio?: number;
  pruneChars?: number;
}

export interface CompactMessagesResult {
  messages: AgentMessage[];
  changed: boolean;
  compacted: boolean;
  summarizedMessages: number;
  prunedToolResults: number;
  beforeTokens: number;
  afterTokens: number;
  error?: string;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function compactMessages(
  options: CompactMessagesOptions,
): Promise<CompactMessagesResult> {
  const pruned = pruneToolOutputs(options.messages, options.pruneChars);
  const beforeTokens = estimateMessagesTokens(options.messages);

  if (
    !shouldCompact(
      pruned.messages,
      options.modelInfo.contextWindow,
      options.thresholdRatio ?? COMPACTION_THRESHOLD_RATIO,
    )
  ) {
    return {
      messages: pruned.messages,
      changed: pruned.prunedToolResults > 0,
      compacted: false,
      summarizedMessages: 0,
      prunedToolResults: pruned.prunedToolResults,
      beforeTokens,
      afterTokens: estimateMessagesTokens(pruned.messages),
    };
  }

  const plan = planCompaction(
    pruned.messages,
    options.modelInfo.contextWindow,
    options.keepRatio ?? KEEP_RECENT_RATIO,
  );
  if (plan.older.length < 2) {
    return {
      messages: pruned.messages,
      changed: pruned.prunedToolResults > 0,
      compacted: false,
      summarizedMessages: 0,
      prunedToolResults: pruned.prunedToolResults,
      beforeTokens,
      afterTokens: estimateMessagesTokens(pruned.messages),
    };
  }

  try {
    const summary = await generateText({
      model: options.model,
      system: COMPACTION_SYSTEM_PROMPT,
      prompt: renderConversationForSummary(plan.older),
      ...(options.signal !== undefined ? { abortSignal: options.signal } : {}),
      maxRetries: 1,
    });
    const text = summary.text.trim();
    if (text.length === 0) {
      throw new Error("The model returned an empty summary.");
    }

    const summaryMessage: AgentMessage = {
      role: "user",
      content: `${SUMMARY_MESSAGE_PREFIX}\n\n${text}`,
    };
    const messages = [...plan.pinned, summaryMessage, ...plan.recent];
    return {
      messages,
      changed: true,
      compacted: true,
      summarizedMessages: plan.older.length,
      prunedToolResults: pruned.prunedToolResults,
      beforeTokens,
      afterTokens: estimateMessagesTokens(messages),
    };
  } catch (error) {
    return {
      messages: pruned.messages,
      changed: pruned.prunedToolResults > 0,
      compacted: false,
      summarizedMessages: 0,
      prunedToolResults: pruned.prunedToolResults,
      beforeTokens,
      afterTokens: estimateMessagesTokens(pruned.messages),
      error: errorMessage(error),
    };
  }
}
