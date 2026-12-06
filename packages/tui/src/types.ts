import type { AgentEvents, AgentMessage, EventBus } from "@sapiens/core";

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
  supportsVision?: boolean;
  pricing?: TuiPricing;
}

/** An image attached to the prompt and sent along with the next turn. */
export interface TuiImageAttachment {
  mimeType: string;
  /** Base64-encoded image bytes. */
  data: string;
  /** Size in bytes, when the source knows it. */
  bytes?: number;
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
  images?: readonly TuiImageAttachment[];
  events: EventBus<AgentEvents>;
  signal: AbortSignal;
}

/** A message injected into a running turn between tool steps. */
export interface TuiSteerRequest {
  id: string;
  prompt: string;
  images?: readonly TuiImageAttachment[];
}

export interface TuiSteerResult {
  delivered: boolean;
  step?: number;
  reason?: string;
}

export interface TuiTurnResult {
  text: string;
  stopReason: string;
  usage: TuiUsage;
  title?: string;
}

export interface TuiSessionSummary {
  id: string;
  /** Epoch millis of the last write. */
  updatedAt: number;
  /** ISO timestamp the session file was created, for the untitled fallback name. */
  createdAt: string;
  /** Working directory the session was recorded in. */
  cwd: string;
  title?: string;
}

export interface TuiSessionSnapshot {
  id: string;
  messages: readonly AgentMessage[];
  usage: TuiUsage;
  title?: string;
}

/** A turn of the active conversation that `/fork` can restart from. */
export interface TuiForkTurn {
  /** 1-based position of the turn's prompt in the conversation. */
  index: number;
  /** Messages kept when forking here, including this turn's answers. */
  retainMessages: number;
  /** The prompt text, single-lined for the picker. */
  preview: string;
}

export interface TuiForkRequest {
  /** Messages to keep, taken from the chosen `TuiForkTurn`. */
  retainMessages: number;
}

export interface TuiController {
  readonly model: TuiModelSummary;
  readonly cwd: string;
  readonly sessionId: string;
  readonly branch?: string;
  readonly title?: string;
  turn(request: TuiTurnRequest): Promise<TuiTurnResult>;
  /**
   * Injects a message into the turn that is currently running. The message is
   * delivered after the current step and its tool calls finish. Returns
   * `delivered: false` when the turn ended before it could be injected.
   */
  steer?(request: TuiSteerRequest): Promise<TuiSteerResult>;
  /** Answers a pending permission request by id. */
  replyPermission?(id: string, choice: TuiPermissionChoice, message?: string): void;
  /**
   * Starts a fresh conversation: drops the message history, rotates the
   * session id, and clears session-scoped state such as permissions. The TUI
   * calls this for `/new`; controllers that do not persist a session may omit
   * it, in which case `/new` only clears the transcript view.
   */
  newSession?(): void;
  /**
   * The turns the active conversation can be restarted from, oldest first. The
   * TUI calls this to fill the `/fork` picker; a controller that omits it (or
   * `forkSession`) makes the command report that forking is unavailable.
   */
  listForkTurns?(): readonly TuiForkTurn[];
  /**
   * Forks the active conversation at the chosen turn and returns the state the
   * transcript should keep showing: the fork keeps the history through that
   * turn, so later turns disappear from the screen. The source session is
   * superseded by the fork.
   */
  forkSession?(request: TuiForkRequest): TuiSessionSnapshot;
  /**
   * Lists the sessions that can be reopened, newest first. The TUI calls this
   * for `/sessions`; omitting it hides the picker on non-persistent controllers.
   */
  listSessions?(): readonly TuiSessionSummary[];
  /**
   * Switches the active session to the given id and returns the history needed
   * to repaint the transcript. Controllers that cannot reopen sessions may omit
   * it.
   */
  resumeSession?(id: string): TuiSessionSnapshot;
  /** Deletes a saved session. */
  deleteSession?(id: string): void;
  /** Replaces the title of a saved session. */
  renameSession?(id: string, title: string): void;
}

export interface TuiOptions {
  controller: TuiController;
  theme?: TuiThemeChoice;
  env?: Record<string, string | undefined>;
  version?: string;
}
