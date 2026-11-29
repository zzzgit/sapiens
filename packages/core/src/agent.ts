import type { LanguageModelV4CallOptions, SharedV4ProviderOptions } from "@ai-sdk/provider";
import type { PermissionAction } from "@sapiens/config";
import { classifyProviderError, normalizeUsage, type NormalizedUsage } from "@sapiens/providers";
import {
  resolveToolPath,
  type Sandbox,
  type ToolDefinition,
  type ToolRegistry,
} from "@sapiens/tools";
import {
  stepCountIs,
  streamText,
  tool,
  type StepResult,
  type StopCondition,
  type ToolSet,
} from "ai";
import { compactMessages } from "./compaction";
import { EventBus, type AgentEvents } from "./events";
import {
  PermissionEngine,
  type PermissionApprover,
  type PermissionRequest,
} from "./permissions";
import { buildSystemPrompt } from "./prompt";
import type {
  AgentMessage,
  AgentResponseMessage,
  AgentResult,
  AgentRunOptions,
  AgentStopReason,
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

const PERMISSION_ACTIONS = new Set<PermissionAction>([
  "read",
  "edit",
  "bash",
  "glob",
  "grep",
  "webfetch",
  "todo",
  "external_directory",
]);

function toolAction(name: string): PermissionAction {
  if (PERMISSION_ACTIONS.has(name as PermissionAction)) {
    return name as PermissionAction;
  }
  if (name === "write") {
    return "edit";
  }
  return "read";
}

function buildPermissionRequest(
  definition: ToolDefinition,
  input: unknown,
  cwd: string,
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

  let resource: string;
  if (action === "bash") {
    resource = typeof record.command === "string" ? record.command : "";
  } else if (action === "webfetch") {
    resource = typeof record.url === "string" ? record.url : "";
  } else {
    resource = path ?? cwd;
  }

  return {
    tool: definition.name,
    action,
    resource,
    ...(path !== undefined ? { path } : {}),
  };
}

function buildSdkTools(
  registry: ToolRegistry,
  cwd: string,
  signal: AbortSignal | undefined,
  events: EventBus<AgentEvents>,
  permissions: PermissionEngine | undefined,
  approve: PermissionApprover | undefined,
  sandbox: Sandbox | undefined,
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
            const request = buildPermissionRequest(definition, input, cwd);
            const approver: PermissionApprover | undefined =
              approve === undefined
                ? undefined
                : async (pending) => {
                    events.emit("permission.request", {
                      tool: pending.tool,
                      action: pending.action,
                      resource: pending.resource,
                    });
                    const approval = await approve(pending);
                    events.emit("permission.result", {
                      tool: pending.tool,
                      action: pending.action,
                      resource: pending.resource,
                      approval,
                      approved: approval !== "reject",
                    });
                    return approval;
                  };

            const outcome = await permissions.authorize(request, approver);
            if (outcome.effect === "deny") {
              const message = `Error: permission denied for ${request.action} on ${request.resource}.`;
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
            ...(sandbox !== undefined ? { sandbox } : {}),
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
  const tools = buildSdkTools(
    options.tools,
    options.cwd,
    options.signal,
    events,
    options.permissions,
    options.approve,
    options.sandbox,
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
    response: readonly AgentResponseMessage[] | undefined,
    fallbackText: string,
  ): AgentMessage[] | undefined {
    if (!contextChanged || workingMessages === undefined) {
      return undefined;
    }
    if (response !== undefined && response.length > 0) {
      return [...workingMessages, ...response];
    }
    if (fallbackText.length > 0) {
      return [...workingMessages, { role: "assistant", content: fallbackText }];
    }
    return [...workingMessages];
  }

  try {
    const result = streamText({
      model: options.model,
      ...reasoningSettings(options),
      system: buildSystemPrompt({
        cwd: options.cwd,
        modelId: options.modelInfo.id,
        tools: [...options.tools.values()] as readonly ToolDefinition[],
      }),
      ...input,
      tools,
      stopWhen: [stepCountIs(maxSteps), doomLoopStop],
      abortSignal: options.signal,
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

    const context = buildContext(responseMessages, finalText);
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
    const context = buildContext(undefined, allText);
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
  }
}
