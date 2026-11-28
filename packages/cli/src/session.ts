import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import type { SapiensConfig } from "@sapiens/config";
import {
  runAgent,
  type AgentMessage,
  type AgentResponseMessage,
} from "@sapiens/core";
import { createLanguageModel, type ModelInfo } from "@sapiens/providers";
import { createToolRegistry, READ_ONLY_TOOLS } from "@sapiens/tools";
import type { TuiController, TuiModelSummary, TuiTurnRequest, TuiTurnResult } from "@sapiens/tui";

export interface InteractiveSessionOptions {
  config: SapiensConfig;
  modelInfo: ModelInfo;
  cwd: string;
  env: Record<string, string | undefined>;
  sessionId?: string;
}

function gitBranch(cwd: string): string | undefined {
  try {
    const output = execFileSync("git", ["branch", "--show-current"], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return output.length > 0 ? output : undefined;
  } catch {
    return undefined;
  }
}

function modelSummary(modelInfo: ModelInfo): TuiModelSummary {
  return {
    id: modelInfo.id,
    provider: modelInfo.provider,
    ...(modelInfo.pricing !== undefined ? { pricing: modelInfo.pricing } : {}),
  };
}

export class InteractiveSession implements TuiController {
  readonly model: TuiModelSummary;
  readonly cwd: string;
  readonly sessionId: string;
  readonly branch?: string;

  private readonly config: SapiensConfig;
  private readonly modelInfo: ModelInfo;
  private readonly languageModel: ReturnType<typeof createLanguageModel>;
  private readonly tools = createToolRegistry(READ_ONLY_TOOLS);
  private messages: AgentMessage[] = [];

  constructor(options: InteractiveSessionOptions) {
    this.config = options.config;
    this.modelInfo = options.modelInfo;
    this.model = modelSummary(options.modelInfo);
    this.cwd = options.cwd;
    this.sessionId = options.sessionId ?? randomUUID().slice(0, 8);
    this.languageModel = createLanguageModel(options.modelInfo, {
      config: options.config,
      env: options.env,
    });
    const branch = gitBranch(options.cwd);
    if (branch !== undefined) {
      this.branch = branch;
    }
  }

  async turn(request: TuiTurnRequest): Promise<TuiTurnResult> {
    const user: AgentMessage = { role: "user", content: request.prompt };
    const result = await runAgent({
      messages: [...this.messages, user],
      model: this.languageModel,
      modelInfo: this.modelInfo,
      config: this.config,
      tools: this.tools,
      cwd: this.cwd,
      signal: request.signal,
      events: request.events,
    });

    const response: AgentResponseMessage[] | undefined = result.messages;
    if (response !== undefined && response.length > 0) {
      this.messages.push(user, ...response);
    } else if (result.stopReason === "model" && result.text.length > 0) {
      this.messages.push(user, { role: "assistant", content: result.text });
    }

    return { text: result.text, stopReason: result.stopReason, usage: result.usage };
  }
}
