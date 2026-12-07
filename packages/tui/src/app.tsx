import type { Accessor, JSX } from "solid-js";
import {
  ErrorBoundary,
  For,
  Index,
  Match,
  Show,
  Switch,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
} from "solid-js";
import {
  SyntaxStyle,
  measureEditText,
  type KeyBinding,
  type TextareaRenderable,
  type TreeSitterClient,
} from "@opentui/core";
import { useKeyboard, useRenderer, useTerminalDimensions } from "@opentui/solid";
import { EventBus, type AgentEvents } from "@sapiens/core";
import {
  ZERO_USAGE,
  addUsage,
  displayPath,
  formatCost,
  formatDuration,
  formatTimestamp,
  formatTokens,
  summarizeToolInput,
  truncateOutput,
} from "./format";
import { buildSyntaxStyles, type Theme } from "./theme";
import { collectTodos, todoMarker, type TodoItem } from "./todos";
import { createClipboard, type Clipboard } from "./clipboard";
import {
  SLASH_COMMANDS,
  commandToken,
  matchSlashCommands,
  type SlashCommand,
} from "./commands";
import { createPromptHistory, type PromptHistory } from "./history";
import {
  EDIT_TOOL_NAMES,
  createModifiedFileTracker,
  type ModifiedFile,
} from "./modified-files";
import { describeImage } from "./images";
import { copySelection } from "./selection";
import { PermissionPrompt } from "./permission";
import { ForkPicker } from "./forks";
import { SessionPicker } from "./sessions";
import { BUSY_STATUS, EDITING_STATUS, StatusLabel } from "./widget/status";
import {
  appendError,
  appendNotice,
  appendTurnFooter,
  appendUser,
  applyTranscriptEvent,
  emptyTranscript,
  finalizeAssistant,
  toggleAllTools,
  transcriptFromMessages,
  type TranscriptEntry,
  type TranscriptState,
} from "./transcript";
import type {
  TuiController,
  TuiForkTurn,
  TuiImageAttachment,
  TuiModelSummary,
  TuiPermissionChoice,
  TuiPermissionRequest,
  TuiSessionSnapshot,
  TuiSessionSummary,
  TuiUsage,
} from "./types";

const KEY_BINDINGS: KeyBinding[] = [
  { name: "return", action: "submit" },
  { name: "kpenter", action: "submit" },
  { name: "return", shift: true, action: "newline" },
  { name: "kpenter", shift: true, action: "newline" },
];

const HELP =
  "Commands: /help · /clear · /new · /fork · /sessions · /quit. Type / for suggestions · Tab completes · Enter runs. Keys: Enter send · Enter while working injects between tool steps · Shift+Enter newline · ↑/↓ prompt history · Ctrl-V attach image · Esc twice interrupt · Ctrl-C abort · Ctrl-D quit · Ctrl-O expand tool. Session picker: ↑/↓ select · Enter switch · Ctrl-R rename · Ctrl-D/X delete. Fork picker: ↑/↓ select · Enter fork. Permission prompts: ←/→ select · Enter confirm · Esc reject.";

/** Both `/<name>` and its description share one row, padded like opencode's popup. */
const COMMAND_DISPLAY_WIDTH =
  Math.max(...SLASH_COMMANDS.map((command) => command.name.length + 1)) + 2;

const TRANSCRIPT_PADDING_X = 2;
const BODY_INDENT = 3;
const SIDEBAR_WIDTH = 42;
const SIDEBAR_BREAKPOINT = 120;
const COPY_STATUS_MS = 1500;
/** A second Esc within this window interrupts the running turn. */
const ESC_ABORT_WINDOW_MS = 1500;
const MAX_ATTACHMENTS = 5;

const LEFT_BORDER_CHARS = {
  topLeft: "",
  topRight: "",
  bottomLeft: "",
  bottomRight: "",
  horizontal: " ",
  vertical: "┃",
  topT: "",
  bottomT: "",
  leftT: "",
  rightT: "",
  cross: "",
};

const PROMPT_BORDER_CHARS = {
  ...LEFT_BORDER_CHARS,
  bottomLeft: "╹",
};

function welcome(version: string): TranscriptState {
  return appendNotice(
    emptyTranscript(),
    `Sapiens ${version} · coding agent · type a prompt, or /help for keys`,
  );
}

function modelName(model: TuiModelSummary): string {
  const prefix = `${model.provider}/`;
  return model.id.startsWith(prefix) ? model.id.slice(prefix.length) : model.id;
}

interface PendingApproval {
  id: string;
  request: TuiPermissionRequest;
}

export interface AppProps {
  controller: TuiController;
  theme: Theme;
  version: string;
  onQuit: () => void;
  treeSitterClient?: TreeSitterClient;
  env?: Record<string, string | undefined>;
  clipboard?: Clipboard;
  history?: PromptHistory;
}

export function App(props: AppProps): JSX.Element {
  const [state, setState] = createSignal<TranscriptState>(welcome(props.version));
  const [busy, setBusy] = createSignal(false);
  const [status, setStatus] = createSignal("ready");
  const [title, setTitle] = createSignal<string | undefined>(props.controller.title);
  const [usage, setUsage] = createSignal<TuiUsage>({ ...ZERO_USAGE });
  const [inputLines, setInputLines] = createSignal(1);
  const [attachments, setAttachments] = createSignal<readonly TuiImageAttachment[]>([]);
  const [readingClipboard, setReadingClipboard] = createSignal(false);
  const [pendingApproval, setPendingApproval] = createSignal<PendingApproval>();
  const [sessionPicker, setSessionPicker] = createSignal<readonly TuiSessionSummary[]>();
  const [forkPicker, setForkPicker] = createSignal<readonly TuiForkTurn[]>();
  const [commandTokenValue, setCommandTokenValue] = createSignal<string>();
  const [commandIndex, setCommandIndex] = createSignal(0);
  const [commandDismissed, setCommandDismissed] = createSignal(false);
  const renderer = useRenderer();
  const clipboard = props.clipboard ?? createClipboard(renderer, { env: props.env });
  const promptHistory = props.history ?? createPromptHistory({ env: props.env });
  const syntaxStyle = SyntaxStyle.fromStyles(
    buildSyntaxStyles(props.theme),
    renderer.nativeScene,
  );

  let textarea: TextareaRenderable | undefined;
  let abortController: AbortController | undefined;
  let abortArmedUntil = 0;
  const followUps: { text: string; images: readonly TuiImageAttachment[] }[] = [];
  const pendingSteers = new Map<
    string,
    { text: string; createdAt: number; images: readonly TuiImageAttachment[] }
  >();
  let steerSequence = 0;
  let quitWhenIdle = false;
  const approvalQueue: PendingApproval[] = [];

  function pumpApprovals(): void {
    if (pendingApproval() !== undefined) {
      return;
    }
    const next = approvalQueue.shift();
    if (next !== undefined) {
      setPendingApproval(next);
      setStatus("waiting for approval…");
    }
  }

  function enqueueApproval(id: string, request: TuiPermissionRequest): void {
    if (pendingApproval()?.id === id || approvalQueue.some((pending) => pending.id === id)) {
      return;
    }
    approvalQueue.push({ id, request });
    pumpApprovals();
  }

  function removeApproval(id: string): void {
    const index = approvalQueue.findIndex((pending) => pending.id === id);
    if (index !== -1) {
      approvalQueue.splice(index, 1);
    }
    if (pendingApproval()?.id === id) {
      setPendingApproval(undefined);
      pumpApprovals();
      if (pendingApproval() === undefined) {
        setStatus(BUSY_STATUS);
      }
    }
  }

  function resolveApproval(choice: TuiPermissionChoice, message?: string): void {
    const pending = pendingApproval();
    if (pending === undefined) {
      return;
    }
    props.controller.replyPermission?.(pending.id, choice, message);
    setPendingApproval(undefined);
    setStatus(BUSY_STATUS);
    pumpApprovals();
  }

  function clearApprovals(): void {
    approvalQueue.length = 0;
    setPendingApproval(undefined);
  }

  function abortTurn(): void {
    abortController?.abort();
    setStatus("aborting…");
  }

  const dimensions = useTerminalDimensions();
  const cost = createMemo(() => formatCost(usage(), props.controller.model.pricing));
  const cwd = createMemo(() => displayPath(props.controller.cwd));
  const modifiedFileTracker = createModifiedFileTracker();
  const modifiedFiles = createMemo<readonly ModifiedFile[]>(() =>
    modifiedFileTracker.collect(state().entries, props.controller.cwd),
  );
  const todos = createMemo(() => collectTodos(state().entries));
  const commandMatches = createMemo<readonly SlashCommand[]>(() => {
    const token = commandTokenValue();
    if (token === undefined || commandDismissed()) {
      return [];
    }
    return matchSlashCommands(token);
  });
  const selectedCommand = createMemo(() => commandMatches()[commandIndex()]);
  // Keep the selection inside the filtered list as the query narrows.
  createEffect(() => {
    const count = commandMatches().length;
    if (count === 0) {
      if (commandIndex() !== 0) {
        setCommandIndex(0);
      }
      return;
    }
    if (commandIndex() >= count) {
      setCommandIndex(count - 1);
    }
  });
  const sidebarVisible = createMemo(() => dimensions().width > SIDEBAR_BREAKPOINT);
  const editing = createMemo(() =>
    state().entries.some(
      (entry) =>
        entry.kind === "tool" && entry.status === "running" && EDIT_TOOL_NAMES.has(entry.name),
    ),
  );
  const activity = createMemo(() =>
    editing() && status() === BUSY_STATUS ? EDITING_STATUS : status(),
  );
  const update = (event: Parameters<typeof applyTranscriptEvent>[1]): void => {
    if (event.type === "tool.start" && EDIT_TOOL_NAMES.has(event.name)) {
      // Snapshot before the tool runs so a later restore or deletion can be
      // measured against the file as this session found it.
      modifiedFileTracker.capture(props.controller.cwd, summarizeToolInput(event.input));
    }
    if (event.type === "tool.start" || event.type === "tool.end") {
      modifiedFileTracker.invalidate();
    }
    setState((current) => applyTranscriptEvent(current, event));
  };

  function requestQuit(): void {
    if (busy()) {
      quitWhenIdle = true;
      clearApprovals();
      abortController?.abort();
      setStatus("finishing…");
      return;
    }
    props.onQuit();
  }

  function toggleTools(): void {
    setState((current) => toggleAllTools(current));
  }

  function resetConversationView(): void {
    promptHistory.reset();
    modifiedFileTracker.clear();
    setState(welcome(props.version));
    setUsage({ ...ZERO_USAGE });
    setTitle(undefined);
    setAttachments([]);
    setStatus("ready");
    textarea?.focus();
  }

  /** `/new` resets the conversation instead of leaving the terminal. */
  function startNewSession(): void {
    if (busy()) {
      setState((current) =>
        appendNotice(current, "[/new ignored — finish or abort the current turn first]"),
      );
      return;
    }
    props.controller.newSession?.();
    resetConversationView();
  }

  /**
   * `/fork` opens the turn picker: forking restarts the conversation from an
   * earlier turn, so the user first chooses which turns to keep.
   */
  function forkConversation(): void {
    if (busy()) {
      setState((current) =>
        appendNotice(current, "[/fork ignored — finish or abort the current turn first]"),
      );
      return;
    }
    const listTurns = props.controller.listForkTurns?.bind(props.controller);
    if (listTurns === undefined || props.controller.forkSession === undefined) {
      setState((current) => appendNotice(current, "[this session cannot be forked]"));
      return;
    }
    let turns: readonly TuiForkTurn[];
    try {
      turns = listTurns();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setState((current) => appendError(current, message));
      return;
    }
    if (turns.length === 0) {
      setState((current) => appendNotice(current, "[no turns to fork yet — send a prompt first]"));
      return;
    }
    setForkPicker(turns);
    setStatus("choose a turn…");
  }

  function closeForkPicker(): void {
    setForkPicker(undefined);
    setStatus(busy() ? BUSY_STATUS : "ready");
    textarea?.focus();
  }

  /**
   * `/fork` selection: the controller moves the conversation into a new session
   * that keeps the chosen turn and drops everything after it, so the transcript
   * is rebuilt from the returned history instead of keeping the old screen.
   */
  function forkAtTurn(turn: TuiForkTurn): void {
    const fork = props.controller.forkSession?.bind(props.controller);
    if (fork === undefined) {
      return;
    }
    let snapshot: TuiSessionSnapshot;
    try {
      snapshot = fork({ retainMessages: turn.retainMessages });
    } catch (error) {
      setForkPicker(undefined);
      const message = error instanceof Error ? error.message : String(error);
      setState((current) => appendError(current, message));
      setStatus("ready");
      textarea?.focus();
      return;
    }
    setForkPicker(undefined);
    // Later turns may have touched files, so the net-change snapshots no longer
    // describe what is on disk.
    modifiedFileTracker.clear();
    setState(
      snapshot.messages.length > 0
        ? transcriptFromMessages(snapshot.messages)
        : welcome(props.version),
    );
    setUsage(snapshot.usage);
    setTitle(snapshot.title);
    setAttachments([]);
    setStatus("ready");
    setState((current) =>
      appendNotice(
        current,
        `[forked at turn ${turn.index} into session ${snapshot.id} — later turns discarded]`,
      ),
    );
    textarea?.focus();
  }

  /** `/sessions` opens the saved-session picker over the transcript. */
  function openSessionPicker(): void {
    if (busy()) {
      setState((current) =>
        appendNotice(current, "[/sessions ignored — finish or abort the current turn first]"),
      );
      return;
    }
    const sessions = props.controller.listSessions?.() ?? [];
    if (sessions.length === 0) {
      setState((current) => appendNotice(current, "[no saved sessions yet]"));
      return;
    }
    setSessionPicker(sessions);
    setStatus("choose a session…");
  }

  function closeSessionPicker(): void {
    setSessionPicker(undefined);
    setStatus(busy() ? BUSY_STATUS : "ready");
    textarea?.focus();
  }

  function switchSession(id: string): void {
    let snapshot: TuiSessionSnapshot | undefined;
    try {
      snapshot = props.controller.resumeSession?.(id) ?? undefined;
    } catch (error) {
      setSessionPicker(undefined);
      const message = error instanceof Error ? error.message : String(error);
      setState((current) => appendError(current, message));
      setStatus("ready");
      textarea?.focus();
      return;
    }
    setSessionPicker(undefined);
    if (snapshot === undefined) {
      setState((current) =>
        appendNotice(current, "[this session cannot be reopened]"),
      );
      setStatus("ready");
      textarea?.focus();
      return;
    }
    promptHistory.reset();
    modifiedFileTracker.clear();
    setState(
      snapshot.messages.length > 0
        ? transcriptFromMessages(snapshot.messages)
        : welcome(props.version),
    );
    setUsage(snapshot.usage);
    setTitle(snapshot.title);
    setAttachments([]);
    setStatus("ready");
    textarea?.focus();
  }

  function pickerError(error: unknown): void {
    setSessionPicker(undefined);
    const message = error instanceof Error ? error.message : String(error);
    setState((current) => appendError(current, message));
    setStatus("ready");
    textarea?.focus();
  }

  /** Deletes a saved session; deleting the active one starts a fresh session. */
  function deleteSession(id: string): void {
    if (props.controller.deleteSession === undefined || busy()) {
      return;
    }
    const wasCurrent = id === props.controller.sessionId;
    try {
      props.controller.deleteSession(id);
    } catch (error) {
      pickerError(error);
      return;
    }
    if (wasCurrent) {
      setSessionPicker(undefined);
      resetConversationView();
      return;
    }
    const sessions = props.controller.listSessions?.() ?? [];
    if (sessions.length === 0) {
      setSessionPicker(undefined);
      setStatus("ready");
      setState((current) => appendNotice(current, "[no saved sessions left]"));
      textarea?.focus();
      return;
    }
    setSessionPicker(sessions);
    setStatus("choose a session…");
  }

  /** Renames a saved session, keeping the header title in sync when active. */
  function renameSession(id: string, name: string): void {
    if (props.controller.renameSession === undefined) {
      return;
    }
    try {
      props.controller.renameSession(id, name);
    } catch (error) {
      pickerError(error);
      return;
    }
    if (id === props.controller.sessionId) {
      setTitle(name.trim());
    }
    setSessionPicker(props.controller.listSessions?.() ?? []);
    setStatus("choose a session…");
  }

  let copyTimer: ReturnType<typeof setTimeout> | undefined;
  let copyStatusBase: string | undefined;

  function copyCurrentSelection(): void {
    const result = copySelection(renderer, clipboard);
    if (result === undefined || !clipboard.feedback) {
      return;
    }
    const message =
      result.status === "failed" ? "clipboard copy failed" : `copied ${result.chars} chars`;
    if (copyTimer === undefined) {
      copyStatusBase = status();
    } else {
      clearTimeout(copyTimer);
    }
    setStatus(message);
    copyTimer = setTimeout(() => {
      copyTimer = undefined;
      const base = copyStatusBase ?? (busy() ? BUSY_STATUS : "ready");
      copyStatusBase = undefined;
      setStatus((current) => (current === message ? base : current));
    }, COPY_STATUS_MS);
  }

  const onSelection = (): void => {
    copyCurrentSelection();
  };
  renderer.on("selection", onSelection);

  let flashTimer: ReturnType<typeof setTimeout> | undefined;

  function flashStatus(message: string): void {
    if (flashTimer !== undefined) {
      clearTimeout(flashTimer);
    }
    setStatus(message);
    flashTimer = setTimeout(() => {
      flashTimer = undefined;
      setStatus((current) => (current === message ? (busy() ? BUSY_STATUS : "ready") : current));
    }, COPY_STATUS_MS);
  }

  function removeAttachment(index: number): void {
    setAttachments((current) => current.filter((_, position) => position !== index));
  }

  async function pasteClipboard(): Promise<void> {
    if (readingClipboard()) {
      return;
    }
    setReadingClipboard(true);
    try {
      const result = await clipboard.read();
      if (result === undefined) {
        flashStatus("clipboard is empty");
        return;
      }
      if (result.kind === "text") {
        if (result.text.length > 0) {
          textarea?.insertText(result.text);
        }
        return;
      }
      if (props.controller.model.supportsVision !== true) {
        setState((current) =>
          appendNotice(current, "[image paste ignored — this model does not accept images]"),
        );
        return;
      }
      setAttachments((current) => [...current, result.image].slice(-MAX_ATTACHMENTS));
      flashStatus(`attached ${describeImage(result.image)}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setState((current) => appendNotice(current, `[image paste failed: ${message}]`));
    } finally {
      setReadingClipboard(false);
    }
  }

  onCleanup(() => {
    renderer.off("selection", onSelection);
    if (copyTimer !== undefined) {
      clearTimeout(copyTimer);
    }
    if (flashTimer !== undefined) {
      clearTimeout(flashTimer);
    }
  });

  useKeyboard((key) => {
    if (key.eventType === "release") {
      return;
    }
    if (
      pendingApproval() !== undefined ||
      sessionPicker() !== undefined ||
      forkPicker() !== undefined
    ) {
      return;
    }
    if (commandMatches().length > 0) {
      if (key.name === "escape") {
        key.preventDefault();
        setCommandDismissed(true);
        return;
      }
      if (
        (key.name === "up" || key.name === "down") &&
        !key.ctrl &&
        !key.meta &&
        !key.shift &&
        !key.option &&
        !key.super
      ) {
        key.preventDefault();
        moveCommandSelection(key.name === "up" ? -1 : 1);
        return;
      }
      if (key.name === "tab" && !key.ctrl && !key.meta) {
        key.preventDefault();
        if (key.shift) {
          moveCommandSelection(-1);
        } else {
          acceptCommand(selectedCommand());
        }
        return;
      }
    }
    // Up and Down browse prompt history from the edges of the composer, and
    // otherwise fall through to the textarea's normal cursor movement.
    if (
      (key.name === "up" || key.name === "down") &&
      textarea !== undefined &&
      renderer.currentFocusedRenderable === textarea &&
      !key.ctrl &&
      !key.meta &&
      !key.shift &&
      !key.option &&
      !key.super
    ) {
      const text = textarea.plainText;
      const row = textarea.scrollY + textarea.visualCursor.visualRow;
      if (key.name === "up") {
        if (textarea.cursorOffset !== 0) {
          if (row === 0) {
            textarea.cursorOffset = 0;
            key.preventDefault();
          }
        } else {
          const previous = promptHistory.previous(text);
          if (previous !== undefined) {
            setPromptText(previous, "start");
            key.preventDefault();
          }
        }
      } else {
        const end = measureEditText(text, { widthMethod: renderer.widthMethod });
        if (textarea.cursorOffset !== end) {
          if (row === Math.max(0, textarea.virtualLineCount - 1)) {
            textarea.cursorOffset = end;
            key.preventDefault();
          }
        } else {
          const next = promptHistory.next(text);
          if (next !== undefined) {
            setPromptText(next, "end");
            key.preventDefault();
          }
        }
      }
    }
    if (key.ctrl && key.name === "v") {
      key.preventDefault();
      void pasteClipboard();
      return;
    }
    if (key.ctrl && key.name === "c") {
      key.preventDefault();
      if (busy()) {
        abortTurn();
      } else {
        setStatus("press Ctrl-D to quit");
      }
      return;
    }
    if (key.ctrl && key.name === "d") {
      key.preventDefault();
      requestQuit();
      return;
    }
    if (key.ctrl && key.name === "o") {
      key.preventDefault();
      toggleTools();
      return;
    }
    if (key.name === "escape") {
      if (busy()) {
        key.preventDefault();
        const now = Date.now();
        if (now < abortArmedUntil) {
          abortArmedUntil = 0;
          abortTurn();
        } else {
          abortArmedUntil = now + ESC_ABORT_WINDOW_MS;
          flashStatus("press esc again to interrupt");
        }
        return;
      }
      if (renderer.hasSelection) {
        renderer.clearSelection();
      }
    }
  });

  /**
   * Puts a message that was not delivered back into the composer instead of
   * silently sending it after the user interrupted the turn.
   */
  function restoreQueued(text: string, images: readonly TuiImageAttachment[] = []): void {
    if (textarea === undefined) {
      return;
    }
    const current = textarea.plainText;
    setPromptText(current.trim().length === 0 ? text : `${text}\n\n${current}`, "end");
    if (images.length > 0) {
      setAttachments((currentImages) =>
        [...images, ...currentImages].slice(-MAX_ATTACHMENTS),
      );
    }
    textarea.focus();
  }

  async function send(
    text: string,
    images: readonly TuiImageAttachment[] = [],
  ): Promise<void> {
    setStatus(BUSY_STATUS);
    setBusy(true);
    setState((current) => appendUser(current, text, Date.now(), images));

    const controller = new AbortController();
    abortController = controller;
    const events = new EventBus<AgentEvents>();
    const startedAt = performance.now();

    events.on("text.delta", (event) => update({ type: "text.delta", ...event }));
    events.on("reasoning.delta", (event) => update({ type: "reasoning.delta", ...event }));
    events.on("tool.start", (event) => update({ type: "tool.start", ...event }));
    events.on("tool.end", (event) => update({ type: "tool.end", ...event }));
    events.on("error", (event) => update({ type: "error", ...event }));
    events.on("step.start", (event) => update({ type: "step.start", ...event }));
    events.on("step.finish", (event) => update({ type: "step.finish", ...event }));
    events.on("permission.request", (event) => {
      enqueueApproval(event.id, {
        tool: event.tool,
        action: event.action,
        resources: event.resources,
        ...(event.save !== undefined ? { save: event.save } : {}),
      });
    });
    events.on("permission.result", (event) => {
      removeApproval(event.id);
    });
    events.on("steering.delivered", (event) => {
      const pending = pendingSteers.get(event.id);
      pendingSteers.delete(event.id);
      if (pending !== undefined) {
        setState((current) =>
          appendUser(current, pending.text, pending.createdAt, pending.images),
        );
      }
      if (pendingApproval() === undefined) {
        setStatus(BUSY_STATUS);
      }
    });
    events.on("compaction", (event) => {
      if (event.error !== undefined) {
        update({ type: "notice", message: `[context] compaction failed: ${event.error}` });
        return;
      }
      const parts: string[] = [];
      if (event.compacted) {
        parts.push(
          `compacted ${event.summarizedMessages} earlier messages (${formatTokens(
            event.beforeTokens,
          )} → ${formatTokens(event.afterTokens)} tokens)`,
        );
      }
      if (event.prunedToolResults > 0) {
        parts.push(`pruned ${event.prunedToolResults} large tool outputs`);
      }
      if (parts.length > 0) {
        update({ type: "notice", message: `[context] ${parts.join("; ")}` });
      }
    });

    let interrupted = false;
    try {
      const result = await props.controller.turn({
        prompt: text,
        ...(images.length > 0 ? { images } : {}),
        events,
        signal: controller.signal,
      });
      interrupted = result.stopReason === "aborted" || controller.signal.aborted;
      if (result.title !== undefined) {
        setTitle(result.title);
      }
      setUsage((current) => addUsage(current, result.usage));
      const durationMs = performance.now() - startedAt;
      const turnCost =
        result.usage.totalTokens > 0
          ? formatCost(result.usage, props.controller.model.pricing)
          : undefined;
      setState((current) =>
        appendTurnFooter(finalizeAssistant(current, result.text), durationMs, {
          ...(result.usage.totalTokens > 0 ? { tokens: result.usage.totalTokens } : {}),
          ...(turnCost !== undefined ? { cost: turnCost } : {}),
          ...(result.stopReason === "aborted" ? { interrupted: true } : {}),
        }),
      );

      if (result.stopReason === "step-limit") {
        setState((current) =>
          appendNotice(current, "[stopped at the step limit — send a follow-up to continue]"),
        );
      } else if (result.stopReason === "doom-loop") {
        setState((current) => appendNotice(current, "[stopped: repeated tool call detected]"));
      }
    } catch (error) {
      interrupted = controller.signal.aborted;
      const message = error instanceof Error ? error.message : String(error);
      setState((current) => appendError(current, message));
    } finally {
      clearApprovals();
      if (interrupted) {
        for (const pending of pendingSteers.values()) {
          restoreQueued(pending.text, pending.images);
        }
        pendingSteers.clear();
      }
      abortController = undefined;
      abortArmedUntil = 0;
      setBusy(false);
      setStatus("ready");
    }

    if (quitWhenIdle) {
      quitWhenIdle = false;
      props.onQuit();
      return;
    }

    if (interrupted) {
      for (const queued of followUps.splice(0)) {
        restoreQueued(queued.text, queued.images);
      }
      textarea?.focus();
      return;
    }

    const next = followUps.shift();
    textarea?.focus();
    if (next !== undefined) {
      void send(next.text, next.images);
    }
  }

  /** Recomputes the command suggestions whenever the composer text changes. */
  function syncCommandToken(text: string): void {
    const next = commandToken(text);
    if (next === commandTokenValue()) {
      return;
    }
    setCommandTokenValue(next);
    setCommandIndex(0);
    setCommandDismissed(false);
  }

  function moveCommandSelection(delta: number): void {
    const total = commandMatches().length;
    if (total === 0) {
      return;
    }
    setCommandIndex((index) => (index + delta + total) % total);
  }

  /** Fills the composer with the chosen command without running it. */
  function acceptCommand(command: SlashCommand | undefined): void {
    if (command === undefined || textarea === undefined) {
      return;
    }
    const text = `/${command.name}`;
    textarea.setText(text);
    setInputLines(1);
    textarea.cursorOffset = measureEditText(text, { widthMethod: renderer.widthMethod });
    setCommandTokenValue(command.name);
    setCommandIndex(0);
    setCommandDismissed(false);
  }

  /** Replaces the composer contents and moves the caret to the requested edge. */
  function setPromptText(text: string, cursor: "start" | "end"): void {
    if (textarea === undefined) {
      return;
    }
    textarea.setText(text);
    setInputLines(Math.min(6, Math.max(1, text.split("\n").length)));
    textarea.cursorOffset =
      cursor === "start" ? 0 : measureEditText(text, { widthMethod: renderer.widthMethod });
    syncCommandToken(text);
  }

  function handleSubmit(): void {
    let text = textarea?.plainText.trim() ?? "";
    // Enter on a partial command runs the highlighted suggestion.
    if (text.startsWith("/") && commandMatches().length > 0) {
      const chosen = selectedCommand();
      if (chosen !== undefined) {
        text = `/${chosen.name}`;
      }
    }
    const images = attachments();
    if (text.length === 0 && images.length === 0) {
      return;
    }
    promptHistory.append(text);
    textarea?.setText("");
    setInputLines(1);
    setCommandTokenValue(undefined);
    setCommandDismissed(false);
    setCommandIndex(0);

    if (text === "/quit" || text === "/exit") {
      requestQuit();
      return;
    }
    if (text === "/help") {
      setState((current) => appendNotice(current, HELP));
      return;
    }
    if (text === "/clear") {
      setState(welcome(props.version));
      setAttachments([]);
      return;
    }
    if (text === "/new") {
      startNewSession();
      return;
    }
    if (text === "/fork") {
      forkConversation();
      return;
    }
    if (text === "/sessions") {
      openSessionPicker();
      return;
    }
    if (text.startsWith("/")) {
      setState((current) =>
        appendNotice(
          current,
          `Unknown command ${text}. Try ${SLASH_COMMANDS.map((command) => `/${command.name}`).join(", ")}.`,
        ),
      );
      return;
    }
    setAttachments([]);
    if (busy()) {
      void steerWhileBusy(text, images);
      return;
    }
    void send(text, images);
  }

  /**
   * While a turn is running, inject the submitted message at the next step
   * boundary. When the turn has no steering channel (or ends first), fall back
   * to sending it as an ordinary follow-up turn.
   */
  async function steerWhileBusy(
    text: string,
    images: readonly TuiImageAttachment[],
  ): Promise<void> {
    const steer = props.controller.steer?.bind(props.controller);
    if (steer === undefined) {
      followUps.push({ text, images });
      setStatus("queued — sends when this turn finishes");
      return;
    }

    steerSequence += 1;
    const id = `steer-${steerSequence}`;
    pendingSteers.set(id, { text, createdAt: Date.now(), images });
    // The user entry is appended by the delivered event, after the current
    // step finishes, so an in-flight reasoning stream is not split.
    setStatus("queued — injects between tool steps");

    let delivered = false;
    let reason: string | undefined;
    try {
      const outcome = await steer({
        id,
        prompt: text,
        ...(images.length > 0 ? { images } : {}),
      });
      delivered = outcome.delivered;
      reason = outcome.reason;
    } catch (error) {
      reason = error instanceof Error ? error.message : String(error);
    }

    if (delivered) {
      // The delivered event appends the user entry at the step boundary.
      return;
    }

    // A delivered event may have already consumed the pending entry.
    if (!pendingSteers.delete(id)) {
      return;
    }
    if (reason === "aborted") {
      restoreQueued(text, images);
      setState((current) =>
        appendNotice(current, "[queued message restored after interrupt]"),
      );
      return;
    }
    if (busy()) {
      followUps.push({ text, images });
      setState((current) =>
        appendNotice(
          current,
          `[not injected (${reason ?? "turn ended"}); queued as a follow-up]`,
        ),
      );
      return;
    }
    void send(text, images);
  }

  return (
    <box flexDirection="row" width="100%" height="100%" backgroundColor={props.theme.bg}>
      <box flexDirection="column" flexGrow={1} height="100%">
          <scrollbox
            flexGrow={1}
            width="100%"
            stickyScroll
            stickyStart="bottom"
            paddingX={TRANSCRIPT_PADDING_X}
            paddingTop={1}
            paddingBottom={1}
            verticalScrollbarOptions={{
              visible: false,
            }}
          >
          <Index each={state().entries}>
            {(entry) => (
              <EntryView
                entry={entry()}
                theme={props.theme}
                model={props.controller.model}
                syntaxStyle={syntaxStyle}
                treeSitterClient={props.treeSitterClient}
                streaming={busy() && state().currentAssistant === entry().id}
              />
            )}
          </Index>
        </scrollbox>

        {sidebarVisible() ? null : (
          <box
            flexDirection="row"
            width="100%"
            flexShrink={0}
            paddingX={TRANSCRIPT_PADDING_X}
            justifyContent="flex-end"
          >
            <text fg={props.theme.muted}>
              {formatTokens(usage().totalTokens)} tokens{cost() !== undefined ? ` · ${cost()}` : ""}
            </text>
          </box>
        )}

        <Show when={pendingApproval()} keyed>
          {(pending: PendingApproval) => (
            <PermissionPrompt
              request={pending.request}
              theme={props.theme}
              onSelect={(choice) => resolveApproval(choice)}
              onAbort={abortTurn}
            />
          )}
        </Show>

        <box
          flexDirection="column"
          flexShrink={0}
          marginX={TRANSCRIPT_PADDING_X}
        >
          <Show when={commandMatches().length > 0}>
            <box
              flexDirection="column"
              width="100%"
              flexShrink={0}
              backgroundColor={props.theme.element}
              border={["left", "right"]}
              borderColor={props.theme.border}
              customBorderChars={LEFT_BORDER_CHARS}
            >
              <For each={commandMatches()}>
                {(command, index) => {
                  const active = (): boolean => index() === commandIndex();
                  return (
                    <box
                      flexDirection="row"
                      flexShrink={0}
                      paddingLeft={1}
                      paddingRight={1}
                      backgroundColor={active() ? props.theme.primary : undefined}
                    >
                      <text
                        fg={active() ? props.theme.bg : props.theme.fg}
                        wrapMode="none"
                        flexShrink={0}
                      >
                        {`/${command.name}`.padEnd(COMMAND_DISPLAY_WIDTH)}
                      </text>
                      <text
                        fg={active() ? props.theme.bg : props.theme.muted}
                        wrapMode="none"
                        flexShrink={1}
                        minWidth={0}
                      >
                        {command.description}
                      </text>
                    </box>
                  );
                }}
              </For>
            </box>
          </Show>
          <box
            flexDirection="column"
            width="100%"
            flexShrink={0}
            backgroundColor={props.theme.element}
            border={["left"]}
            borderColor={props.theme.secondary}
            customBorderChars={PROMPT_BORDER_CHARS}
            paddingLeft={2}
            paddingRight={2}
            paddingTop={1}
            paddingBottom={1}
            onMouseDown={() => textarea?.focus()}
          >
            <Show when={attachments().length > 0}>
              <box flexDirection="column" flexShrink={0} paddingBottom={1}>
                <Index each={attachments()}>
                  {(image, index) => (
                    <box flexDirection="row" gap={1}>
                      <text fg={props.theme.accent}>▣</text>
                      <text fg={props.theme.fg}>{describeImage(image())}</text>
                      <text
                        fg={props.theme.muted}
                        onMouseDown={(event) => {
                          event.stopPropagation();
                          removeAttachment(index);
                        }}
                      >
                        remove
                      </text>
                    </box>
                  )}
                </Index>
              </box>
            </Show>
            <textarea
              ref={(element) => {
                textarea = element;
              }}
              flexGrow={1}
              height={inputLines()}
              initialValue=""
              placeholder="Ask anything…"
              focused
              backgroundColor={props.theme.element}
              focusedBackgroundColor={props.theme.element}
              textColor={props.theme.fg}
              focusedTextColor={props.theme.fg}
              cursorColor={props.theme.fg}
              onSubmit={() => handleSubmit()}
              onContentChange={() => {
                const text = textarea?.plainText ?? "";
                setInputLines(Math.min(6, Math.max(1, text.split("\n").length)));
                syncCommandToken(text);
              }}
              keyBindings={KEY_BINDINGS}
            />
            <box flexDirection="row" flexShrink={0} gap={1} paddingTop={1}>
              <text fg={props.theme.fg}>{modelName(props.controller.model)}</text>
              <text fg={props.theme.muted}>{props.controller.model.provider}</text>
            </box>
          </box>
          <box
            flexDirection="column"
            width="100%"
            flexShrink={0}
            paddingTop={1}
            height={2}
          >
            <box flexDirection="row" width="100%" justifyContent="space-between">
              {status() === "ready" ? <text /> : <StatusLabel label={activity()} theme={props.theme} />}
              {busy() ? (
                <text fg={props.theme.fg}>
                  esc <span style={{ fg: props.theme.muted }}>interrupt</span>
                </text>
              ) : (
                <text />
              )}
            </box>
          </box>
        </box>
      </box>
      {sidebarVisible() ? (
        <Sidebar
          theme={props.theme}
          version={props.version}
          title={title()}
          cwd={cwd()}
          {...(props.controller.branch !== undefined
            ? { branch: props.controller.branch }
            : {})}
          usage={usage()}
          cost={cost()}
          todos={todos()}
          modifiedFiles={modifiedFiles()}
        />
      ) : null}
      <Show when={sessionPicker()}>
        {(sessions: Accessor<readonly TuiSessionSummary[]>) => (
          <SessionPicker
            sessions={sessions()}
            currentId={props.controller.sessionId}
            theme={props.theme}
            onSelect={(id) => switchSession(id)}
            onClose={closeSessionPicker}
            {...(props.controller.deleteSession !== undefined
              ? { onDelete: deleteSession }
              : {})}
            {...(props.controller.renameSession !== undefined
              ? { onRename: renameSession }
              : {})}
          />
        )}
      </Show>
      <Show when={forkPicker()}>
        {(turns: Accessor<readonly TuiForkTurn[]>) => (
          <ForkPicker
            turns={turns()}
            theme={props.theme}
            onSelect={(turn) => forkAtTurn(turn)}
            onClose={closeForkPicker}
          />
        )}
      </Show>
    </box>
  );
}

interface SidebarProps {
  theme: Theme;
  version: string;
  title?: string;
  cwd: string;
  branch?: string;
  usage: TuiUsage;
  cost?: string;
  todos: TodoItem[];
  modifiedFiles: readonly ModifiedFile[];
}

/** opencode colors the in-progress row with the warning token and the rest muted. */
function todoColor(theme: Theme, status: TodoItem["status"]): string | undefined {
  return status === "in_progress" ? theme.warn : theme.muted;
}

function splitSidebarPath(path: string): { dir: string; name: string } {
  const slash = path.lastIndexOf("/");
  if (slash < 0) {
    return { dir: "", name: path };
  }
  if (slash === 0) {
    return { dir: "/", name: path.slice(1) };
  }
  return { dir: `${path.slice(0, slash)}/`, name: path.slice(slash + 1) };
}

function Sidebar(props: SidebarProps): JSX.Element {
  const theme = props.theme;
  const path = splitSidebarPath(props.cwd);

  return (
    <box
      width={SIDEBAR_WIDTH}
      height="100%"
      flexShrink={0}
      backgroundColor={theme.panel}
      paddingTop={1}
      paddingBottom={1}
      paddingLeft={2}
      paddingRight={2}
    >
      <box flexDirection="column" paddingRight={1} paddingBottom={1} flexShrink={0}>
        <text fg={theme.fg} wrapMode="word">
          <b>{props.title ?? "New session"}</b>
        </text>
      </box>

      <scrollbox flexGrow={1}>
        <box flexDirection="column" gap={1}>
          <box flexDirection="column">
            <text fg={theme.fg}>Context</text>
            {props.cost !== undefined ? <text fg={theme.muted}>{props.cost} spent</text> : null}
            <text fg={theme.muted}>
              {props.usage.cachedInputTokens > 0
                ? [
                    <span>{`${formatTokens(props.usage.inputTokens - props.usage.cachedInputTokens)},\t`}</span>,
                    <span style={{ fg: theme.faint }}>
                      {`+${formatTokens(props.usage.cachedInputTokens)} cached`}
                    </span>,
                  ]
                : formatTokens(props.usage.inputTokens)}
            </text>
            <text fg={theme.muted}>
              {props.usage.reasoningTokens > 0
                ? [
                    <span>{`${formatTokens(props.usage.outputTokens - props.usage.reasoningTokens)},\t`}</span>,
                    <span style={{ fg: theme.faint }}>
                      {`${formatTokens(props.usage.reasoningTokens)} reasoning`}
                    </span>,
                  ]
                : formatTokens(props.usage.outputTokens)}
            </text>
          </box>

          {props.todos.some((todo) => todo.status !== "completed") ? (
            <box flexDirection="column">
              <text fg={theme.fg}>Todo</text>
              <Index each={props.todos}>
                {(todo) => (
                  <box flexDirection="row">
                    <text fg={todoColor(theme, todo().status)}>{todoMarker(todo().status)} </text>
                    <box flexGrow={1}>
                      <text fg={todoColor(theme, todo().status)} wrapMode="word">
                        {todo().content}
                      </text>
                    </box>
                  </box>
                )}
              </Index>
            </box>
          ) : null}

          {props.modifiedFiles.length > 0 ? (
            <box flexDirection="column">
              <text fg={theme.fg}>Modified files</text>
              <Index each={props.modifiedFiles}>
                {(file) => (
                  <text fg={theme.muted} wrapMode="word">
                    {file().path}
                    {file().changes > 1 ? ` ×${file().changes}` : ""}
                  </text>
                )}
              </Index>
            </box>
          ) : null}
        </box>
      </scrollbox>

      <box flexShrink={0} gap={1} paddingTop={1}>
        <text>
          <span style={{ fg: theme.muted }}>{path.dir}</span>
          <span style={{ fg: theme.fg }}>{path.name}</span>
          {props.branch !== undefined ? (
            <span style={{ fg: theme.muted }}>: {props.branch}</span>
          ) : null}
        </text>
        <text fg={theme.muted}>
          <span style={{ fg: theme.success }}>• </span>
          <b style={{ fg: theme.success }}>Sapiens</b>
          <span> {props.version}</span>
        </text>
      </box>
    </box>
  );
}

interface EntryViewProps {
  entry: TranscriptEntry;
  theme: Theme;
  model: TuiModelSummary;
  syntaxStyle: SyntaxStyle;
  treeSitterClient?: TreeSitterClient;
  streaming: boolean;
}

type UserEntry = Extract<TranscriptEntry, { kind: "user" }>;
type AssistantEntry = Extract<TranscriptEntry, { kind: "assistant" }>;
type ReasoningEntry = Extract<TranscriptEntry, { kind: "reasoning" }>;
type ToolEntry = Extract<TranscriptEntry, { kind: "tool" }>;
type ErrorEntry = Extract<TranscriptEntry, { kind: "error" }>;
type NoticeEntry = Extract<TranscriptEntry, { kind: "notice" }>;
type FooterEntry = Extract<TranscriptEntry, { kind: "footer" }>;

interface UserMessageProps {
  entry: UserEntry;
  theme: Theme;
}

function UserMessage(props: UserMessageProps): JSX.Element {
  return (
    <box
      flexDirection="column"
      marginBottom={1}
      paddingLeft={2}
      paddingTop={1}
      paddingBottom={1}
      backgroundColor={props.theme.panel}
      border={["left", "right"]}
      borderColor={props.theme.secondary}
      customBorderChars={LEFT_BORDER_CHARS}
    >
      <Show when={props.entry.images !== undefined && props.entry.images.length > 0}>
        <box flexDirection="column" gap={0}>
          <Index each={props.entry.images ?? []}>
            {(image) => (
              <text fg={props.theme.muted}>▣ {describeImage(image())}</text>
            )}
          </Index>
        </box>
      </Show>
      <Show when={props.entry.text.length > 0}>
        <text fg={props.theme.fg} wrapMode="word">
          {props.entry.text}
        </text>
      </Show>
      <text fg={props.theme.muted}>{formatTimestamp(props.entry.createdAt)}</text>
    </box>
  );
}

interface AssistantMarkdownProps {
  text: string;
  streaming: boolean;
  theme: Theme;
  syntaxStyle: SyntaxStyle;
  treeSitterClient?: TreeSitterClient;
}

function AssistantMarkdown(props: AssistantMarkdownProps): JSX.Element {
  const content = createMemo(() => props.text.trim());
  return (
    <box flexDirection="column" marginBottom={1} width="100%" paddingLeft={BODY_INDENT}>
      <ErrorBoundary
        fallback={() => (
          <text fg={props.theme.fg} wrapMode="word">
            {content()}
          </text>
        )}
      >
        <markdown
          content={content()}
          syntaxStyle={props.syntaxStyle}
          streaming={props.streaming}
          conceal
          width="100%"
          {...(props.theme.fg !== undefined ? { fg: props.theme.fg } : {})}
          {...(props.treeSitterClient !== undefined
            ? { treeSitterClient: props.treeSitterClient }
            : {})}
        />
      </ErrorBoundary>
    </box>
  );
}

function footerLabel(
  entry: Extract<TranscriptEntry, { kind: "footer" }>,
  model: TuiModelSummary,
): string {
  const head = `▣ ${modelName(model)}`;
  if (entry.interrupted === true) {
    return `${head} · interrupted`;
  }
  const tokens =
    entry.tokens !== undefined ? ` · ${formatTokens(entry.tokens ?? 0)} tokens` : "";
  const cost = entry.cost !== undefined ? ` · ${entry.cost}` : "";
  return `${head} · ${formatDuration(entry.durationMs)}${tokens}${cost}`;
}

function toolStatus(entry: Extract<TranscriptEntry, { kind: "tool" }>): {
  icon: string;
  label: string;
} {
  if (entry.status === "running") {
    return { icon: "◆", label: "running" };
  }
  const duration = entry.durationMs !== undefined ? formatDuration(entry.durationMs) : "";
  if (entry.status === "error") {
    return { icon: "✗", label: duration.length > 0 ? `failed ${duration}` : "failed" };
  }
  return { icon: "#", label: duration };
}

function expandedOutput(output: string | undefined): string {
  if (output === undefined || output.length === 0) {
    return "(no output)";
  }
  const result = truncateOutput(output, { maxLines: 2000, maxChars: 50_000 });
  return result.truncated ? `${result.text}\n… ${result.hiddenLines} more lines (truncated)` : result.text;
}

/** Failed tool calls keep a short output preview; successful ones collapse to their title row. */
function collapsedError(entry: Extract<TranscriptEntry, { kind: "tool" }>): string {
  if (entry.output === undefined || entry.output.length === 0) {
    return "(no output)";
  }
  const result = truncateOutput(entry.output, { maxLines: 4, maxChars: 400 });
  if (!result.truncated) {
    return result.text;
  }
  return `${result.text}\n… Ctrl-O expands and collapses tool output`;
}

function EntryView(props: EntryViewProps): JSX.Element {
  const theme = props.theme;

  return (
    <Switch>
      <Match when={props.entry.kind === "user" ? props.entry : undefined}>
        {(entry: Accessor<UserEntry>) => <UserMessage entry={entry()} theme={theme} />}
      </Match>
      <Match when={props.entry.kind === "assistant" ? props.entry : undefined}>
        {(entry: Accessor<AssistantEntry>) => (
          <AssistantMarkdown
            text={entry().text}
            streaming={props.streaming}
            theme={theme}
            syntaxStyle={props.syntaxStyle}
            treeSitterClient={props.treeSitterClient}
          />
        )}
      </Match>
      <Match when={props.entry.kind === "reasoning" ? props.entry : undefined}>
        {(entry: Accessor<ReasoningEntry>) => (
          <box
            flexDirection="column"
            marginTop={1}
            marginBottom={1}
            paddingLeft={2}
            border={["left", "right"]}
            borderColor={theme.element}
            customBorderChars={LEFT_BORDER_CHARS}
          >
            <text fg={theme.muted} wrapMode="word">
              <i>Thinking:</i> {entry().text}
            </text>
          </box>
        )}
      </Match>
      <Match when={props.entry.kind === "tool" ? props.entry : undefined}>
        {(entry: Accessor<ToolEntry>) => {
          const status = createMemo(() => toolStatus(entry()));
          const color = (): string | undefined =>
            entry().status === "error"
              ? theme.error
              : entry().status === "ok"
                ? theme.muted
                : theme.fg;
          return (
            <box
              flexDirection="column"
              marginBottom={1}
              paddingTop={1}
              paddingBottom={1}
              paddingLeft={2}
              gap={1}
              backgroundColor={theme.panel}
              border={["left", "right"]}
              borderColor={theme.bg}
              customBorderChars={LEFT_BORDER_CHARS}
            >
              <box flexDirection="row">
                <text fg={color()}>{status().icon} </text>
                <text fg={theme.muted}>{entry().title}</text>
                {status().label.length > 0 ? (
                  <text fg={theme.muted}> · {status().label}</text>
                ) : null}
              </box>
              {entry().detail !== undefined ? (
                <text fg={theme.muted} wrapMode="word">
                  {entry().detail}
                </text>
              ) : null}
              {entry().expanded ? (
                <text
                  fg={entry().status === "error" ? theme.error : theme.fg}
                  wrapMode="word"
                >
                  {expandedOutput(entry().output)}
                </text>
              ) : entry().status === "error" ? (
                <text fg={theme.error} wrapMode="word">
                  {collapsedError(entry())}
                </text>
              ) : null}
            </box>
          );
        }}
      </Match>
      <Match when={props.entry.kind === "error" ? props.entry : undefined}>
        {(entry: Accessor<ErrorEntry>) => (
          <box flexDirection="column" marginBottom={1} paddingLeft={BODY_INDENT}>
            <text fg={theme.error} wrapMode="word">
              error: {entry().message}
            </text>
          </box>
        )}
      </Match>
      <Match when={props.entry.kind === "notice" ? props.entry : undefined}>
        {(entry: Accessor<NoticeEntry>) => (
          <box marginBottom={1} paddingLeft={BODY_INDENT}>
            <text fg={theme.muted} wrapMode="word">
              {entry().message}
            </text>
          </box>
        )}
      </Match>
      <Match when={props.entry.kind === "footer" ? props.entry : undefined}>
        {(entry: Accessor<FooterEntry>) => (
          <box marginBottom={1} paddingLeft={BODY_INDENT}>
            <text fg={theme.muted}>{footerLabel(entry(), props.model)}</text>
          </box>
        )}
      </Match>
    </Switch>
  );
}
