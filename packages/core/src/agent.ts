import { randomUUID } from "node:crypto";
import { dirname, join, sep } from "node:path";
import type { LanguageModelV4CallOptions, SharedV4ProviderOptions } from "@ai-sdk/provider";
import type { PermissionAction } from "@sapiens/config";
import { classifyProviderError, normalizeUsage, type NormalizedUsage } from "@sapiens/providers";
import {
  resolveToolPath,
  type ToolDefinition,
  type ToolRegistry,
} from "@sapiens/tools";
import {
  experimental_createSteering,
  stepCountIs,
  streamText,
  tool,
  type StepResult,
  type StopCondition,
  type ToolSet,
} from "ai";
import { compactMessages } from "./compaction";
import { EventBus, type AgentEvents } from "./events";
import { loadProjectInstructions } from "./instructions";
import { PermissionEngine, type PermissionRequest } from "./permissions";
import { buildSystemPrompt } from "./prompt";
import {
  userMessage,
  type AgentMessage,
  type AgentResponseMessage,
  type AgentResult,
  type AgentRunOptions,
  type AgentSteering,
  type AgentStopReason,
} from "./types";

export const DOOM_LOOP_THRESHOLD = 3;

const EMPTY_USAGE: NormalizedUsage = {
  inputTokens: 0,
  outputTokens: 0,
  totalTokens: 0,
  cachedInputTokens: 0,
  reasoningTokens: 0,
};

function addUsage(left: NormalizedUsage, right: NormalizedUsage): NormalizedUsage {
  return {
    inputTokens: left.inputTokens + right.inputTokens,
    outputTokens: left.outputTokens + right.outputTokens,
    totalTokens: left.totalTokens + right.totalTokens,
    cachedInputTokens: left.cachedInputTokens + right.cachedInputTokens,
    reasoningTokens: left.reasoningTokens + right.reasoningTokens,
  };
}

type ReasoningSettings = {
  reasoning?: LanguageModelV4CallOptions["reasoning"];
  providerOptions?: SharedV4ProviderOptions;
};

function reasoningSettings(options: AgentRunOptions): ReasoningSettings {
  const reasoning =
    options.config.reasoning ??
    (options.modelInfo.supportsReasoning === true ? "medium" : undefined);
  if (reasoning === undefined) {
    return {};
  }

  const settings: ReasoningSettings = { reasoning };
  if (reasoning !== "none") {
    if (options.modelInfo.provider === "google") {
      settings.providerOptions = {
        google: { thinkingConfig: { includeThoughts: true } },
      };
    } else if (options.modelInfo.provider === "openai") {
      settings.providerOptions = {
        openai: { reasoningSummary: "auto" },
      };
    }
  }
  return settings;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) {
    return error.message;
  }
  if (typeof error === "string") {
    return error;
  }
  return String(error);
}

function fatalErrorMessage(error: unknown): string {
  const info = classifyProviderError(error);
  switch (info.kind) {
    case "auth":
      return `${info.message} Check the provider API key and credentials.`;
    case "rate-limit":
      return `${info.message} Wait and retry, or check the provider rate limits.`;
    case "context-overflow":
      return `${info.message} The conversation is too large for this model.`;
    case "network":
      return `${info.message} Check network connectivity and the provider base URL.`;
    default:
      return info.message;
  }
}

function detectDoomLoop(steps: readonly StepResult<ToolSet>[]): boolean {
  const counts = new Map<string, number>();
  for (const step of steps) {
    for (const call of step.toolCalls) {
      const signature = `${call.toolName}:${JSON.stringify(call.input)}`;
      const count = (counts.get(signature) ?? 0) + 1;
      if (count >= DOOM_LOOP_THRESHOLD) {
        return true;
      }
      counts.set(signature, count);
    }
  }
  return false;
}

const ACTION_FOR_TOOL: Record<string, string> = {
  bash: "shell",
  write: "edit",
};

function toolAction(name: string): PermissionAction {
  return ACTION_FOR_TOOL[name] ?? name;
}

interface PermissionRequestContext {
  toolCallId?: string;
  messageId?: string;
}

/**
 * Best-effort split of a shell command into its top-level subcommands.
 *
 * Splits on top-level `;`, newlines, `&&`, `||`, `|`, and background `&`, while
 * respecting quotes and backslash escapes. Command substitutions (`$(...)` and
 * backticks) stay part of the surrounding command but their inner commands are
 * scanned recursively so permission rules can match them. Heredoc bodies are
 * treated as opaque data and `#` comments are ignored.
 */
export function splitShellCommands(command: string): string[] {
  const { top, nested } = scanShellCommands(stripHeredocBodies(command));
  return [...top, ...nested];
}

interface ShellScan {
  top: string[];
  nested: string[];
}

function scanShellCommands(input: string): ShellScan {
  const top: string[] = [];
  const nested: string[] = [];
  let current = "";
  let quote: "'" | '"' | undefined;
  let index = 0;

  const push = (): void => {
    const trimmed = current.trim();
    if (trimmed.length > 0) {
      top.push(trimmed);
    }
    current = "";
  };

  while (index < input.length) {
    const character = input[index]!;

    if (quote === "'") {
      current += character;
      if (character === "'") {
        quote = undefined;
      }
      index += 1;
      continue;
    }

    if (character === "\\") {
      current += character;
      if (index + 1 < input.length) {
        current += input[index + 1]!;
        index += 2;
      } else {
        index += 1;
      }
      continue;
    }

    if (character === "$" && input[index + 1] === "(" && input[index + 2] !== "(") {
      const end = matchParenthesis(input, index + 1);
      if (end !== -1) {
        const inner = scanShellCommands(stripHeredocBodies(input.slice(index + 2, end)));
        nested.push(...inner.top, ...inner.nested);
        current += input.slice(index, end + 1);
        index = end + 1;
        continue;
      }
    }
    if (character === "`") {
      const end = matchBacktick(input, index + 1);
      if (end !== -1) {
        const inner = scanShellCommands(stripHeredocBodies(input.slice(index + 1, end)));
        nested.push(...inner.top, ...inner.nested);
        current += input.slice(index, end + 1);
        index = end + 1;
        continue;
      }
    }

    if (quote === '"') {
      if (character === '"') {
        quote = undefined;
      }
      current += character;
      index += 1;
      continue;
    }

    if (character === "'") {
      quote = "'";
      current += character;
      index += 1;
      continue;
    }
    if (character === '"') {
      quote = '"';
      current += character;
      index += 1;
      continue;
    }

    if (character === "#" && (current.length === 0 || /\s$/.test(current))) {
      while (index < input.length && input[index] !== "\n") {
        index += 1;
      }
      continue;
    }

    if (character === "\n" || character === ";") {
      push();
      index += 1;
      continue;
    }
    if (character === "&" && input[index + 1] === "&") {
      push();
      index += 2;
      continue;
    }
    if (character === "|" && input[index + 1] === "|") {
      push();
      index += 2;
      continue;
    }
    if (character === "|") {
      push();
      index += 1;
      continue;
    }
    if (character === "&") {
      const previous = current.trimEnd().slice(-1);
      if (previous === ">" || previous === "<" || input[index + 1] === ">") {
        current += character;
      } else {
        push();
      }
      index += 1;
      continue;
    }

    current += character;
    index += 1;
  }

  push();
  return { top, nested };
}

function matchParenthesis(input: string, openIndex: number): number {
  let depth = 0;
  let quote: "'" | '"' | undefined;

  for (let index = openIndex; index < input.length; index += 1) {
    const character = input[index]!;

    if (quote === "'") {
      if (character === "'") {
        quote = undefined;
      }
      continue;
    }
    if (character === "\\") {
      index += 1;
      continue;
    }
    if (quote === '"') {
      if (character === '"') {
        quote = undefined;
      }
      continue;
    }
    if (character === "'") {
      quote = "'";
      continue;
    }
    if (character === '"') {
      quote = '"';
      continue;
    }
    if (character === "(") {
      depth += 1;
      continue;
    }
    if (character === ")") {
      depth -= 1;
      if (depth === 0) {
        return index;
      }
    }
  }

  return -1;
}

function matchBacktick(input: string, startIndex: number): number {
  for (let index = startIndex; index < input.length; index += 1) {
    if (input[index] === "\\") {
      index += 1;
      continue;
    }
    if (input[index] === "`") {
      return index;
    }
  }
  return -1;
}

interface Heredoc {
  delimiter: string;
  stripTabs: boolean;
}

function stripHeredocBodies(input: string): string {
  let output = "";
  let quote: "'" | '"' | undefined;
  let index = 0;
  let pending: Heredoc[] = [];

  while (index < input.length) {
    const character = input[index]!;

    if (quote === "'") {
      output += character;
      if (character === "'") {
        quote = undefined;
      }
      index += 1;
      continue;
    }

    if (character === "\\") {
      output += character;
      if (index + 1 < input.length) {
        output += input[index + 1]!;
        index += 2;
      } else {
        index += 1;
      }
      continue;
    }

    if (quote === '"') {
      if (character === '"') {
        quote = undefined;
      }
      output += character;
      index += 1;
      continue;
    }

    if (character === "'") {
      quote = "'";
      output += character;
      index += 1;
      continue;
    }
    if (character === '"') {
      quote = '"';
      output += character;
      index += 1;
      continue;
    }

    if (character === "<" && input[index + 1] === "<" && input[index + 2] !== "<") {
      let cursor = index + 2;
      let stripTabs = false;
      if (input[cursor] === "-") {
        stripTabs = true;
        cursor += 1;
      }
      while (input[cursor] === " " || input[cursor] === "\t") {
        cursor += 1;
      }
      const match = /^[^\s;&|<>()]+/.exec(input.slice(cursor));
      if (match !== null) {
        const token = match[0]!;
        let delimiter = token;
        if (
          (delimiter.startsWith("'") && delimiter.endsWith("'")) ||
          (delimiter.startsWith('"') && delimiter.endsWith('"'))
        ) {
          delimiter = delimiter.slice(1, -1);
        }
        pending.push({ delimiter, stripTabs });
        output += input.slice(index, cursor + token.length);
        index = cursor + token.length;
        continue;
      }
    }

    if (character === "\n" && pending.length > 0) {
      output += character;
      index += 1;
      for (const doc of pending) {
        while (index < input.length) {
          let lineEnd = input.indexOf("\n", index);
          if (lineEnd === -1) {
            lineEnd = input.length;
          }
          let line = input.slice(index, lineEnd);
          index = lineEnd < input.length ? lineEnd + 1 : lineEnd;
          if (doc.stripTabs) {
            line = line.replace(/^\t+/, "");
          }
          if (line === doc.delimiter) {
            break;
          }
        }
      }
      pending = [];
      continue;
    }

    output += character;
    index += 1;
  }

  return output;
}

function webfetchSavePatterns(url: string): readonly string[] {
  if (/[*?]/.test(url)) {
    return [];
  }
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return [];
    }
    return [parsed.origin, `${parsed.origin}/*`];
  } catch {
    return [];
  }
}

function fileSavePatterns(path: string): readonly string[] {
  const directory = dirname(path);
  if (directory === path || directory === "" || directory === sep) {
    return [path];
  }
  return [join(directory, "*")];
}

function permissionMetadata(
  action: PermissionAction,
  path: string | undefined,
  url: string | undefined,
  command: string | undefined,
): Record<string, unknown> | undefined {
  if (action === "shell" && command !== undefined) {
    return { command };
  }
  if (action === "webfetch" && url !== undefined) {
    return { url };
  }
  if (path !== undefined) {
    return { path };
  }
  return undefined;
}

function buildPermissionRequest(
  definition: ToolDefinition,
  input: unknown,
  cwd: string,
  context: PermissionRequestContext = {},
): PermissionRequest {
  const record =
    typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {};
  const action = toolAction(definition.name);
  const pathParam = definition.pathParams[0];
  let path: string | undefined;
  if (pathParam !== undefined) {
    const value = record[pathParam];
    if (typeof value === "string" && value.length > 0) {
      path = resolveToolPath(cwd, value);
    }
  }

  const command = typeof record.command === "string" ? record.command : undefined;
  const url = typeof record.url === "string" ? record.url : undefined;

  let resources: string[];
  if (action === "shell") {
    const parsed = splitShellCommands(command ?? "");
    resources = parsed.length > 0 ? parsed : [command ?? ""];
  } else if (action === "webfetch") {
    resources = [url ?? ""];
  } else {
    resources = [path ?? cwd];
  }

  let save: readonly string[] | undefined;
  if (action === "edit" && path !== undefined) {
    save = fileSavePatterns(path);
  } else if (action === "webfetch" && url !== undefined) {
    save = webfetchSavePatterns(url);
  }

  const metadata = permissionMetadata(action, path, url, command);

  return {
    tool: definition.name,
    action,
    resources,
    ...(path !== undefined ? { path } : {}),
    ...(save !== undefined ? { save } : {}),
    ...(metadata !== undefined ? { metadata } : {}),
    ...(context.toolCallId !== undefined
      ? {
          source: {
            type: "tool" as const,
            id: context.toolCallId,
            ...(context.messageId !== undefined ? { messageID: context.messageId } : {}),
          },
        }
      : {}),
  };
}

function buildSdkTools(
  registry: ToolRegistry,
  cwd: string,
  signal: AbortSignal | undefined,
  events: EventBus<AgentEvents>,
  permissions: PermissionEngine | undefined,
  batchId: string,
  interactive: boolean,
): ToolSet {
  const tools: ToolSet = {};
  for (const [name, definition] of registry) {
    tools[name] = tool({
      description: definition.description,
      inputSchema: definition.inputSchema,
      execute: async (input, options) => {
        const started = performance.now();
        events.emit("tool.start", { id: options.toolCallId, name, input });
        try {
          if (permissions !== undefined) {
            const request = buildPermissionRequest(definition, input, cwd, {
              toolCallId: options.toolCallId,
              messageId: batchId,
            });
            const asked = permissions.ask(request);
            if (asked.effect === "ask" && !interactive) {
              permissions.reply(asked.id, "reject");
            }

            const outcome = await asked.outcome;
            if (outcome.effect === "deny") {
              const message =
                outcome.message !== undefined
                  ? `Error: ${outcome.message}`
                  : `Error: permission denied for ${request.action} on ${request.resources.join(", ")}.`;
              events.emit("tool.end", {
                id: options.toolCallId,
                name,
                output: message,
                durationMs: Math.round(performance.now() - started),
                isError: true,
              });
              return message;
            }
          }

          const output = await definition.execute(input, {
            cwd,
            signal: options.abortSignal ?? signal,
          });
          events.emit("tool.end", {
            id: options.toolCallId,
            name,
            output,
            durationMs: Math.round(performance.now() - started),
            isError: false,
          });
          return output;
        } catch (error) {
          const message = errorMessage(error);
          events.emit("tool.end", {
            id: options.toolCallId,
            name,
            output: message,
            durationMs: Math.round(performance.now() - started),
            isError: true,
          });
          return `Error: ${message}`;
        }
      },
    });
  }
  return tools;
}

function finish(
  events: EventBus<AgentEvents>,
  result: AgentResult,
): AgentResult {
  events.emit("turn.finish", {
    stopReason: result.stopReason,
    steps: result.steps,
    usage: result.usage,
  });
  return result;
}

export async function runAgent(options: AgentRunOptions): Promise<AgentResult> {
  if ((options.prompt === undefined) === (options.messages === undefined)) {
    throw new Error("runAgent requires exactly one of `prompt` or `messages`.");
  }

  const events = options.events ?? new EventBus<AgentEvents>();
  const batchId = randomUUID();
  const interactive = options.interactive === true;
  options.permissions?.setEventSink({
    request: (event) => events.emit("permission.request", event),
    result: (event) => events.emit("permission.result", event),
  });
  const onAbort = (): void => {
    options.permissions?.rejectPending();
  };
  options.signal?.addEventListener("abort", onAbort, { once: true });
  const tools = buildSdkTools(
    options.tools,
    options.cwd,
    options.signal,
    events,
    options.permissions,
    batchId,
    interactive,
  );
  const maxSteps = options.config.limits.maxSteps;

  let allText = "";
  let lastStepText = "";
  let stepCount = 0;
  let usage = EMPTY_USAGE;
  let aborted = options.signal?.aborted === true;
  let doomLoop = false;
  let contextChanged = false;

  const doomLoopStop: StopCondition<ToolSet> = ({ steps }) => {
    doomLoop = detectDoomLoop(steps);
    return doomLoop;
  };

  let workingMessages: AgentMessage[] | undefined =
    options.messages !== undefined ? [...options.messages] : undefined;
  if (workingMessages !== undefined && options.signal?.aborted !== true) {
    const compacted = await compactMessages({
      messages: workingMessages,
      model: options.model,
      modelInfo: options.modelInfo,
      ...(options.signal !== undefined ? { signal: options.signal } : {}),
    });
    workingMessages = compacted.messages;
    contextChanged = compacted.changed;
    if (compacted.changed || compacted.error !== undefined) {
      events.emit("compaction", {
        compacted: compacted.compacted,
        summarizedMessages: compacted.summarizedMessages,
        prunedToolResults: compacted.prunedToolResults,
        beforeTokens: compacted.beforeTokens,
        afterTokens: compacted.afterTokens,
        ...(compacted.error !== undefined ? { error: compacted.error } : {}),
      });
    }
  }

  const input =
    options.prompt !== undefined
      ? { prompt: options.prompt }
      : { messages: workingMessages ?? [] };

  function buildContext(
    steps: readonly StepResult<ToolSet>[] | undefined,
    response: readonly AgentResponseMessage[] | undefined,
    fallbackText: string,
  ): AgentMessage[] | undefined {
    const steered = steps?.some((step) => (step.experimental_steeringMessages?.length ?? 0) > 0);
    if ((!contextChanged && steered !== true) || workingMessages === undefined) {
      return undefined;
    }
    if (steered === true && steps !== undefined) {
      // Keep steering messages in the step that received them so a later turn
      // replays the injection at the right position in the history.
      const messages = [...workingMessages];
      for (const step of steps) {
        messages.push(...(step.experimental_steeringMessages ?? []));
        messages.push(...step.response.messages);
      }
      return messages;
    }
    if (response !== undefined && response.length > 0) {
      return [...workingMessages, ...response];
    }
    if (fallbackText.length > 0) {
      return [...workingMessages, { role: "assistant", content: fallbackText }];
    }
    return [...workingMessages];
  }

  const instructions =
    options.config.instructions === false ? undefined : loadProjectInstructions(options.cwd);

  const steering =
    options.onSteeringReady !== undefined ? experimental_createSteering() : undefined;
  if (steering !== undefined) {
    const handle: AgentSteering = {
      async steer({ id, prompt, images = [] }) {
        const outcome = await steering.steer(userMessage(prompt, images), { id });
        if (outcome.type === "delivered") {
          return { type: "delivered", id: outcome.id, step: outcome.stepNumber + 1 };
        }
        return { type: "not-delivered", id: outcome.id, reason: outcome.reason };
      },
    };
    options.onSteeringReady?.(handle);
  }

  try {
    const result = streamText({
      model: options.model,
      ...reasoningSettings(options),
      system: buildSystemPrompt({
        cwd: options.cwd,
        modelId: options.modelInfo.id,
        tools: [...options.tools.values()] as readonly ToolDefinition[],
        instructions,
      }),
      ...input,
      tools,
      stopWhen: [stepCountIs(maxSteps), doomLoopStop],
      abortSignal: options.signal,
      ...(steering !== undefined ? { experimental_steering: steering } : {}),
      maxRetries: options.maxRetries ?? 2,
      onError: ({ error }) => {
        events.emit("error", { message: errorMessage(error), fatal: false });
      },
    });

    for await (const part of result.fullStream) {
      switch (part.type) {
        case "start-step": {
          stepCount += 1;
          lastStepText = "";
          events.emit("step.start", { step: stepCount });
          break;
        }
        case "text-delta": {
          allText += part.text;
          lastStepText += part.text;
          events.emit("text.delta", { text: part.text });
          break;
        }
        case "reasoning-delta": {
          events.emit("reasoning.delta", { text: part.text });
          break;
        }
        case "steering-message": {
          events.emit("steering.delivered", { id: part.id, step: part.stepNumber + 1 });
          break;
        }
        case "finish-step": {
          const stepUsage = normalizeUsage(part.usage);
          usage = addUsage(usage, stepUsage);
          events.emit("step.finish", {
            step: stepCount,
            finishReason: part.finishReason,
            usage: stepUsage,
          });
          break;
        }
        case "finish": {
          usage = normalizeUsage(part.totalUsage);
          events.emit("usage", usage);
          break;
        }
        case "abort": {
          aborted = true;
          break;
        }
        case "error": {
          events.emit("error", { message: errorMessage(part.error), fatal: false });
          break;
        }
        default:
          break;
      }
    }

    let stopReason: AgentStopReason = "model";
    if (aborted || options.signal?.aborted === true) {
      stopReason = "aborted";
    } else if (doomLoop) {
      stopReason = "doom-loop";
    } else {
      try {
        if ((await result.stoppedBy) === "stop-condition") {
          stopReason = "step-limit";
        }
      } catch {
        // An unavailable stop reason falls back to a natural model stop.
      }
    }

    let finalText = lastStepText.length > 0 ? lastStepText : allText;
    try {
      const text = await result.text;
      if (text.length > 0) {
        finalText = text;
      }
    } catch {
      // Aborted or failed streams keep the text accumulated from deltas.
    }

    try {
      usage = normalizeUsage(await result.usage);
    } catch {
      // Keep the per-step total when the total usage is unavailable.
    }

    let finishReason: string | undefined;
    try {
      finishReason = await result.finishReason;
    } catch {
      // Leave the finish reason unset when the stream ended abnormally.
    }

    let responseMessages: AgentResponseMessage[] | undefined;
    try {
      responseMessages = await result.responseMessages;
    } catch {
      // Aborted or failed streams may not have a complete response to replay.
    }

    let steps: readonly StepResult<ToolSet>[] | undefined;
    try {
      steps = await result.steps;
    } catch {
      // Aborted or failed streams may not have complete step records.
    }

    const context = buildContext(steps, responseMessages, finalText);
    return finish(events, {
      text: finalText,
      steps: stepCount,
      usage,
      stopReason,
      ...(finishReason !== undefined ? { finishReason } : {}),
      ...(responseMessages !== undefined ? { messages: responseMessages } : {}),
      ...(context !== undefined ? { context } : {}),
    });
  } catch (error) {
    const wasAborted = options.signal?.aborted === true;
    const message = fatalErrorMessage(error);
    events.emit("error", { message, fatal: !wasAborted });
    const context = buildContext(undefined, undefined, allText);
    const result: AgentResult = {
      text: allText,
      steps: stepCount,
      usage,
      stopReason: wasAborted ? "aborted" : "error",
      ...(context !== undefined ? { context } : {}),
    };
    if (!wasAborted) {
      result.error = message;
    }
    return finish(events, result);
  } finally {
    options.signal?.removeEventListener("abort", onAbort);
    options.permissions?.setEventSink(undefined);
    options.permissions?.rejectPending();
  }
}
