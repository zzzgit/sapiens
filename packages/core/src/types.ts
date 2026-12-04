import type { SapiensConfig } from "@sapiens/config";
import type { ModelInfo, NormalizedUsage } from "@sapiens/providers";
import type { ToolRegistry } from "@sapiens/tools";
import type {
  AssistantModelMessage,
  LanguageModel,
  ModelMessage,
  ToolModelMessage,
  UserContent,
  UserModelMessage,
} from "ai";
import type { AgentEvents, EventBus } from "./events";
import type { PermissionEngine } from "./permissions";

export type AgentStopReason = "model" | "step-limit" | "doom-loop" | "aborted" | "error";

export type AgentMessage = ModelMessage;
export type AgentResponseMessage = AssistantModelMessage | ToolModelMessage;

/** An image attached to a user turn, with bytes base64-encoded so it can persist in a session. */
export interface AgentImageInput {
  mimeType: string;
  data: string;
}

/**
 * Builds the user message for a turn, folding any attached images into the
 * multi-part content shape the AI SDK providers expect for vision models.
 */
export function userMessage(
  prompt: string,
  images: readonly AgentImageInput[] = [],
): UserModelMessage {
  if (images.length === 0) {
    return { role: "user", content: prompt };
  }
  const content: UserContent = [];
  if (prompt.length > 0) {
    content.push({ type: "text", text: prompt });
  }
  for (const image of images) {
    content.push({
      type: "file",
      mediaType: image.mimeType,
      data: { type: "data", data: image.data },
    });
  }
  return { role: "user", content };
}

/** A message to inject into a running turn at the next step boundary. */
export interface AgentSteeringInput {
  id: string;
  prompt: string;
  images?: readonly AgentImageInput[];
}

export type AgentSteeringOutcome =
  | { type: "delivered"; id: string; step: number }
  | { type: "not-delivered"; id: string; reason: string };

/**
 * Accepts follow-up input while a turn is running. Messages are injected after
 * the current step and its tool calls finish, before the next model call.
 */
export interface AgentSteering {
  steer(input: AgentSteeringInput): Promise<AgentSteeringOutcome>;
}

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
  /** Registers a handle for injecting messages between tool steps. */
  onSteeringReady?: (steering: AgentSteering) => void;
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
