import type { SapiensConfig } from "@sapiens/config";
import type { ModelInfo, NormalizedUsage } from "@sapiens/providers";
import type { ToolRegistry } from "@sapiens/tools";
import type { LanguageModel } from "ai";
import type { AgentEvents, EventBus } from "./events";

export type AgentStopReason = "model" | "step-limit" | "doom-loop" | "aborted" | "error";

export interface AgentRunOptions {
  prompt: string;
  model: LanguageModel;
  modelInfo: ModelInfo;
  config: SapiensConfig;
  tools: ToolRegistry;
  cwd: string;
  signal?: AbortSignal;
  events?: EventBus<AgentEvents>;
  maxRetries?: number;
}

export interface AgentResult {
  text: string;
  steps: number;
  usage: NormalizedUsage;
  stopReason: AgentStopReason;
  finishReason?: string;
  error?: string;
}
