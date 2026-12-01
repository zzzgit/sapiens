import type { AgentEvents, EventBus } from "@sapiens/core";

export type TuiThemeChoice = "auto" | "light" | "dark";

export interface TuiUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  cachedInputTokens: number;
  reasoningTokens: number;
}

export interface TuiPricing {
  inputPer1M: number;
  outputPer1M: number;
  cachedInputPer1M?: number;
}

export interface TuiModelSummary {
  id: string;
  provider: string;
  pricing?: TuiPricing;
}

export type TuiPermissionChoice = "once" | "always" | "reject";

export interface TuiPermissionRequest {
  tool: string;
  action: string;
  resources: readonly string[];
  save?: readonly string[];
}

export interface TuiTurnRequest {
  prompt: string;
  events: EventBus<AgentEvents>;
  signal: AbortSignal;
}

export interface TuiTurnResult {
  text: string;
  stopReason: string;
  usage: TuiUsage;
  title?: string;
}

export interface TuiController {
  readonly model: TuiModelSummary;
  readonly cwd: string;
  readonly sessionId: string;
  readonly branch?: string;
  readonly title?: string;
  turn(request: TuiTurnRequest): Promise<TuiTurnResult>;
  /** Answers a pending permission request by id. */
  replyPermission?(id: string, choice: TuiPermissionChoice, message?: string): void;
}

export interface TuiOptions {
  controller: TuiController;
  theme?: TuiThemeChoice;
  env?: Record<string, string | undefined>;
  version?: string;
}
