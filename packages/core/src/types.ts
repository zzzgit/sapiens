import type { SapiensConfig } from "@sapiens/config";
import type { ModelInfo, NormalizedUsage } from "@sapiens/providers";
import type { ToolRegistry } from "@sapiens/tools";
import type { AssistantModelMessage, LanguageModel, ModelMessage, ToolModelMessage } from "ai";
import type { AgentEvents, EventBus } from "./events";
import type { PermissionEngine } from "./permissions";

export type AgentStopReason = "model" | "step-limit" | "doom-loop" | "aborted" | "error";

export type AgentMessage = ModelMessage;
export type AgentResponseMessage = AssistantModelMessage | ToolModelMessage;

export interface AgentRunOptions {
  prompt?: string;
  messages?: readonly AgentMessage[];
  model: LanguageModel;
  modelInfo: ModelInfo;
  config: SapiensConfig;
  tools: ToolRegistry;
  cwd: string;
  signal?: AbortSignal;
  events?: EventBus<AgentEvents>;
  maxRetries?: number;
  permissions?: PermissionEngine;
  /** A front-end will answer pending requests through the engine's registry. */
  interactive?: boolean;
}

export interface AgentResult {
  text: string;
  steps: number;
  usage: NormalizedUsage;
  stopReason: AgentStopReason;
  finishReason?: string;
  error?: string;
  messages?: AgentResponseMessage[];
  context?: AgentMessage[];
}
