import { execFileSync } from "node:child_process";
import type { SapiensConfig } from "@sapiens/config";
import {
  FileSessionStore,
  PermissionEngine,
  deleteSession as deleteSessionFile,
  forkSession as forkSessionFile,
  generateSessionTitle,
  listSessions as listSessionSummaries,
  listSessionTurns,
  readSessionApprovals,
  readSessionMessages,
  readSessionTitle,
  readSessionUsage,
  renameSession as renameSessionFile,
  runAgent,
  userMessage,
  type AgentMessage,
  type AgentResponseMessage,
  type AgentSteering,
} from "@sapiens/core";
import { createLanguageModel, type ModelInfo } from "@sapiens/providers";
import { createToolRegistry, selectTools } from "@sapiens/tools";
import type {
  TuiController,
  TuiForkRequest,
  TuiForkTurn,
  TuiModelSummary,
  TuiPermissionChoice,
  TuiSessionSnapshot,
  TuiSessionSummary,
  TuiSteerRequest,
  TuiSteerResult,
  TuiTurnRequest,
  TuiTurnResult,
} from "@sapiens/tui";
import {
  buildSapiensResumeArgv,
  createHerdrReporter,
  type HerdrReporter,
} from "./herdr";

export interface InteractiveSessionOptions {
  config: SapiensConfig;
  modelInfo: ModelInfo;
  cwd: string;
  env: Record<string, string | undefined>;
  sessionId?: string;
  messages?: readonly AgentMessage[];
  version?: string;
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

/**
 * The conversation's opening prompt: what a title describes. A forked session
 * starts at the turn it was forked at, so this stays the name-worthy message
 * rather than the last thing the user typed.
 */
function openingUserText(messages: readonly AgentMessage[]): string | undefined {
  for (const message of messages) {
    if (message.role !== "user") {
      continue;
    }
    const text =
      typeof message.content === "string"
        ? message.content
        : message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join(" ");
    if (text.trim().length > 0) {
      return text;
    }
  }
  return undefined;
}

function modelSummary(modelInfo: ModelInfo): TuiModelSummary {
  return {
    id: modelInfo.id,
    provider: modelInfo.provider,
    supportsVision: modelInfo.supportsVision,
    ...(modelInfo.pricing !== undefined ? { pricing: modelInfo.pricing } : {}),
  };
}

export class InteractiveSession implements TuiController {
  readonly model: TuiModelSummary;
  readonly cwd: string;
  sessionId: string;
  readonly branch?: string;
  title?: string;

  private readonly config: SapiensConfig;
  private readonly modelInfo: ModelInfo;
  private readonly env: Record<string, string | undefined>;
  private readonly version: string | undefined;
  private readonly languageModel: ReturnType<typeof createLanguageModel>;
  private readonly tools: ReturnType<typeof createToolRegistry>;
  private store: FileSessionStore;
  private permissions: PermissionEngine;
  private herdr: HerdrReporter;
  private messages: AgentMessage[];
  private steering: AgentSteering | undefined;
  /**
   * The name the conversation had before a fork rewound it. The next titling
   * call asks for a different one, so a continuation that opens with a similar
   * request cannot end up with the title of the session it replaced.
   */
  private supersededTitle: string | undefined;

  constructor(options: InteractiveSessionOptions) {
    this.config = options.config;
    this.modelInfo = options.modelInfo;
    this.model = modelSummary(options.modelInfo);
    this.cwd = options.cwd;
    this.env = options.env;
    this.version = options.version;
    this.tools = createToolRegistry(selectTools(options.config.tools));
    this.store = new FileSessionStore({
      ...(options.sessionId !== undefined ? { id: options.sessionId } : {}),
      env: options.env,
      cwd: options.cwd,
      model: options.modelInfo.id,
      provider: options.modelInfo.provider,
      ...(options.version !== undefined ? { version: options.version } : {}),
    });
    this.sessionId = this.store.id;
    this.title = readSessionTitle(this.sessionId, { env: options.env });
    this.messages = [...(options.messages ?? [])];
    this.languageModel = createLanguageModel(options.modelInfo, {
      config: options.config,
      env: options.env,
    });
    this.permissions = new PermissionEngine({
      rules: options.config.permissions,
      cwd: options.cwd,
      sessionGrants: readSessionApprovals(this.sessionId, { env: options.env }),
      onGrant: (rule) => this.store.appendApproval(rule),
      onAudit: (audit) => this.store.appendAudit(audit),
    });
    const branch = gitBranch(options.cwd);
    if (branch !== undefined) {
      this.branch = branch;
    }

    this.herdr = this.createReporter();
    this.herdr.report("idle");
  }

  private createReporter(): HerdrReporter {
    const resumeArgv = buildSapiensResumeArgv({
      sessionId: this.sessionId,
      modelId: this.modelInfo.id,
      cwd: this.cwd,
    });
    return createHerdrReporter({
      env: this.env,
      sessionId: this.sessionId,
      ...(resumeArgv !== undefined ? { resumeArgv } : {}),
    });
  }

  /**
   * `/new`: forgets the conversation, rotates to a fresh session file, drops
   * session-scoped permission grants, and repoints Herdr at the new session.
   * Callers must not invoke this while a turn is running.
   */
  newSession(): void {
    this.messages = [];
    this.title = undefined;
    this.supersededTitle = undefined;
    this.permissions.close();
    this.store = new FileSessionStore({
      env: this.env,
      cwd: this.cwd,
      model: this.modelInfo.id,
      provider: this.modelInfo.provider,
      ...(this.version !== undefined ? { version: this.version } : {}),
    });
    this.sessionId = this.store.id;
    this.permissions = new PermissionEngine({
      rules: this.config.permissions,
      cwd: this.cwd,
      onGrant: (rule) => this.store.appendApproval(rule),
      onAudit: (audit) => this.store.appendAudit(audit),
    });
    this.herdr.release();
    this.herdr = this.createReporter();
    this.herdr.report("idle");
  }

  /**
   * `/fork`: the turns of the active conversation, oldest first, so the picker
   * can offer "restart from here" choices.
   */
  listForkTurns(): readonly TuiForkTurn[] {
    return listSessionTurns(this.sessionId, { env: this.env });
  }

  /**
   * `/fork` selection: forks the active conversation at the chosen turn into a
   * fresh session file, keeping the history through that turn. The superseded
   * original is deleted: the fork replaces it, so leaving it behind would list
   * two indistinguishable sessions in `/sessions`.
   */
  forkSession(request: TuiForkRequest): TuiSessionSnapshot {
    const sourceId = this.sessionId;
    const sourceTitle = readSessionTitle(sourceId, { env: this.env });
    const fork = forkSessionFile(sourceId, {
      env: this.env,
      cwd: this.cwd,
      model: this.modelInfo.id,
      provider: this.modelInfo.provider,
      ...(this.version !== undefined ? { version: this.version } : {}),
      retainMessages: request.retainMessages,
    });
    // The dropped tail is the point of the fork, and the fork supersedes the
    // source, so the source file must not linger as a duplicate row.
    deleteSessionFile(sourceId, { env: this.env });

    this.permissions.close();
    this.store = fork;
    this.sessionId = fork.id;
    this.messages = readSessionMessages(this.sessionId, { env: this.env });
    // Core drops the title when the fork rewound, so the continuation names
    // itself on its next prompt; hand that call the name it replaced.
    this.title = readSessionTitle(this.sessionId, { env: this.env });
    this.supersededTitle = this.title === undefined ? sourceTitle : undefined;
    // Core copies the original grants into the fork, so the continuation keeps
    // the approvals it already earned.
    this.permissions = new PermissionEngine({
      rules: this.config.permissions,
      cwd: this.cwd,
      sessionGrants: readSessionApprovals(this.sessionId, { env: this.env }),
      onGrant: (rule) => this.store.appendApproval(rule),
      onAudit: (audit) => this.store.appendAudit(audit),
    });

    this.herdr.release();
    this.herdr = this.createReporter();
    this.herdr.report("idle");

    return {
      id: this.sessionId,
      messages: [...this.messages],
      usage: readSessionUsage(this.sessionId, { env: this.env }),
      ...(this.title !== undefined ? { title: this.title } : {}),
    };
  }

  /** Saved sessions for the `/sessions` picker, newest first, scoped to this project. */
  listSessions(): readonly TuiSessionSummary[] {
    return listSessionSummaries({ env: this.env, cwd: this.cwd }).map((summary) => ({
      id: summary.id,
      updatedAt: summary.updatedAt,
      createdAt: summary.createdAt,
      cwd: summary.cwd,
      ...(summary.title !== undefined ? { title: summary.title } : {}),
    }));
  }

  /**
   * `/sessions` selection: repoints the store, permissions, and Herdr at a
   * saved session and loads its history for the transcript. Callers must not
   * invoke this while a turn is running.
   */
  resumeSession(id: string): TuiSessionSnapshot {
    const messages = readSessionMessages(id, { env: this.env });
    const title = readSessionTitle(id, { env: this.env });
    const usage = readSessionUsage(id, { env: this.env });

    this.permissions.close();
    this.store = new FileSessionStore({
      id,
      env: this.env,
      cwd: this.cwd,
      model: this.modelInfo.id,
      provider: this.modelInfo.provider,
      ...(this.version !== undefined ? { version: this.version } : {}),
    });
    this.sessionId = this.store.id;
    this.messages = [...messages];
    this.title = title;
    this.supersededTitle = undefined;
    this.permissions = new PermissionEngine({
      rules: this.config.permissions,
      cwd: this.cwd,
      sessionGrants: readSessionApprovals(id, { env: this.env }),
      onGrant: (rule) => this.store.appendApproval(rule),
      onAudit: (audit) => this.store.appendAudit(audit),
    });

    this.herdr.release();
    this.herdr = this.createReporter();
    this.herdr.report("idle");

    return {
      id: this.sessionId,
      messages: [...this.messages],
      usage,
      ...(title !== undefined ? { title } : {}),
    };
  }

  /** Deletes a saved session, rotating to a fresh one when it is active. */
  deleteSession(id: string): void {
    deleteSessionFile(id, { env: this.env });
    if (id === this.sessionId) {
      this.newSession();
    }
  }

  /** Renames a saved session and keeps the active title in sync. */
  renameSession(id: string, title: string): void {
    renameSessionFile(id, title, { env: this.env });
    if (id === this.sessionId) {
      this.title = title.trim();
    }
  }

  replyPermission(id: string, choice: TuiPermissionChoice, message?: string): void {
    this.permissions.reply(id, choice, message);
  }

  async steer(request: TuiSteerRequest): Promise<TuiSteerResult> {
    const steering = this.steering;
    if (steering === undefined) {
      return { delivered: false, reason: "idle" };
    }
    const outcome = await steering.steer({
      id: request.id,
      prompt: request.prompt,
      ...(request.images !== undefined
        ? { images: request.images.map(({ mimeType, data }) => ({ mimeType, data })) }
        : {}),
    });
    return outcome.type === "delivered"
      ? { delivered: true, step: outcome.step }
      : { delivered: false, reason: outcome.reason };
  }

  async turn(request: TuiTurnRequest): Promise<TuiTurnResult> {
    this.herdr.report("working");
    const stopBlocked = request.events.on("permission.request", (event) => {
      this.herdr.report("blocked", {
        message: `Needs approval: ${event.tool} ${event.action} ${event.resources.join(" ")}`,
      });
    });
    const stopWorking = request.events.on("permission.result", () => {
      this.herdr.report("working");
    });
    try {
      return await this.runTurn(request);
    } finally {
      stopBlocked();
      stopWorking();
      this.steering = undefined;
      this.herdr.report("idle");
    }
  }

  /** Releases Sapiens from the Herdr pane after the TUI exits. */
  async shutdown(): Promise<void> {
    this.permissions.close();
    this.herdr.release();
    await this.herdr.flush();
  }

  private async runTurn(request: TuiTurnRequest): Promise<TuiTurnResult> {
    const user = userMessage(request.prompt, request.images ?? []);
    this.store.appendMessage(user);
    // Keep the prompt in memory even when the turn is aborted, so the next
    // turn still sees the conversation context.
    this.messages.push(user);

    const titlePromise =
      this.title === undefined && request.prompt.trim().length > 0
        ? generateSessionTitle({
            model: this.languageModel,
            // Name the conversation by what it opened with, not by whichever
            // prompt happened to trigger the first titling call.
            prompt: openingUserText(this.messages) ?? request.prompt,
            ...(this.supersededTitle !== undefined
              ? { currentTitle: this.supersededTitle }
              : {}),
            signal: request.signal,
          }).catch(() => undefined)
        : undefined;

    const result = await runAgent({
      messages: [...this.messages],
      model: this.languageModel,
      modelInfo: this.modelInfo,
      config: this.config,
      tools: this.tools,
      cwd: this.cwd,
      signal: request.signal,
      events: request.events,
      permissions: this.permissions,
      interactive: true,
      onSteeringReady: (steering) => {
        this.steering = steering;
      },
    });

    if (result.context !== undefined) {
      this.messages = [...result.context];
      this.store.appendContext(result.context);
    } else {
      const response: AgentResponseMessage[] | undefined = result.messages;
      if (response !== undefined && response.length > 0) {
        this.messages.push(...response);
        this.store.appendMessages(response);
      } else if (result.stopReason === "model" && result.text.length > 0) {
        this.messages.push({ role: "assistant", content: result.text });
        this.store.appendMessage({ role: "assistant", content: result.text });
      }
    }
    this.store.appendTurn({
      stopReason: result.stopReason,
      steps: result.steps,
      usage: result.usage,
    });

    const title = titlePromise !== undefined ? await titlePromise : undefined;
    this.supersededTitle = undefined;
    if (title !== undefined) {
      this.title = title;
      this.store.setTitle(title);
    }

    return {
      text: result.text,
      stopReason: result.stopReason,
      usage: result.usage,
      ...(title !== undefined ? { title } : {}),
    };
  }
}
