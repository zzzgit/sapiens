import type { Accessor, JSX } from "solid-js";
import {
  ErrorBoundary,
  Index,
  Match,
  Switch,
  createMemo,
  createSignal,
  onCleanup,
} from "solid-js";
import {
  SyntaxStyle,
  type KeyBinding,
  type TextareaRenderable,
  type TreeSitterClient,
} from "@opentui/core";
import { useKeyboard, useRenderer } from "@opentui/solid";
import { EventBus, type AgentEvents } from "@sapiens/core";
import {
  ZERO_USAGE,
  addUsage,
  displayPath,
  formatCost,
  formatDuration,
  formatTimestamp,
  formatTokens,
  truncateOutput,
} from "./format";
import { buildSyntaxStyles, type Theme } from "./theme";
import { createClipboard, type Clipboard } from "./clipboard";
import { copySelection } from "./selection";
import {
  appendError,
  appendNotice,
  appendTurnFooter,
  appendUser,
  applyTranscriptEvent,
  emptyTranscript,
  finalizeAssistant,
  toggleAllTools,
  type TranscriptEntry,
  type TranscriptState,
} from "./transcript";
import type {
  TuiController,
  TuiModelSummary,
  TuiPermissionChoice,
  TuiPermissionRequest,
  TuiUsage,
} from "./types";

const KEY_BINDINGS: KeyBinding[] = [
  { name: "return", action: "submit" },
  { name: "kpenter", action: "submit" },
  { name: "return", shift: true, action: "newline" },
  { name: "kpenter", shift: true, action: "newline" },
];

const HELP =
  "Commands: /help · /clear · /quit. Keys: Enter send · Shift+Enter newline · Ctrl-C abort · Ctrl-D quit · Ctrl-O expand tool. Permission prompts: y once · a always (session) · n reject.";

const TRANSCRIPT_PADDING_X = 2;
const BODY_INDENT = 3;
const COPY_STATUS_MS = 1500;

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
  request: TuiPermissionRequest;
  resolve: (choice: TuiPermissionChoice) => void;
}

export interface AppProps {
  controller: TuiController;
  theme: Theme;
  version: string;
  onQuit: () => void;
  treeSitterClient?: TreeSitterClient;
  env?: Record<string, string | undefined>;
  clipboard?: Clipboard;
}

export function App(props: AppProps): JSX.Element {
  const [state, setState] = createSignal<TranscriptState>(welcome(props.version));
  const [busy, setBusy] = createSignal(false);
  const [status, setStatus] = createSignal("ready");
  const [usage, setUsage] = createSignal<TuiUsage>({ ...ZERO_USAGE });
  const [inputLines, setInputLines] = createSignal(1);
  const [pendingApproval, setPendingApproval] = createSignal<PendingApproval>();
  const renderer = useRenderer();
  const clipboard = props.clipboard ?? createClipboard(renderer, { env: props.env });
  const syntaxStyle = SyntaxStyle.fromStyles(
    buildSyntaxStyles(props.theme),
    renderer.nativeScene,
  );

  let textarea: TextareaRenderable | undefined;
  let abortController: AbortController | undefined;
  let queued: string | undefined;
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

  function requestApproval(request: TuiPermissionRequest): Promise<TuiPermissionChoice> {
    return new Promise((resolve) => {
      approvalQueue.push({ request, resolve });
      pumpApprovals();
    });
  }

  function resolveApproval(choice: TuiPermissionChoice): void {
    if (choice === "reject") {
      rejectPendingApprovals();
      setStatus("working…");
      return;
    }
    const pending = pendingApproval();
    if (pending === undefined) {
      return;
    }
    setPendingApproval(undefined);
    pending.resolve(choice);
    setStatus("working…");
    pumpApprovals();
  }

  function rejectPendingApprovals(): void {
    while (approvalQueue.length > 0) {
      approvalQueue.shift()!.resolve("reject");
    }
    const pending = pendingApproval();
    if (pending !== undefined) {
      setPendingApproval(undefined);
      pending.resolve("reject");
    }
  }

  function abortTurn(): void {
    rejectPendingApprovals();
    abortController?.abort();
    setStatus("aborting…");
  }

  const cost = createMemo(() => formatCost(usage(), props.controller.model.pricing));
  const cwd = createMemo(() => displayPath(props.controller.cwd));
  const update = (event: Parameters<typeof applyTranscriptEvent>[1]): void => {
    setState((current) => applyTranscriptEvent(current, event));
  };

  function requestQuit(): void {
    if (busy()) {
      quitWhenIdle = true;
      rejectPendingApprovals();
      abortController?.abort();
      setStatus("finishing…");
      return;
    }
    props.onQuit();
  }

  function toggleTools(): void {
    setState((current) => toggleAllTools(current));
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
      const base = copyStatusBase ?? (busy() ? "working…" : "ready");
      copyStatusBase = undefined;
      setStatus((current) => (current === message ? base : current));
    }, COPY_STATUS_MS);
  }

  const onSelection = (): void => {
    copyCurrentSelection();
  };
  renderer.on("selection", onSelection);

  onCleanup(() => {
    renderer.off("selection", onSelection);
    if (copyTimer !== undefined) {
      clearTimeout(copyTimer);
    }
  });

  useKeyboard((key) => {
    if (key.eventType === "release") {
      return;
    }
    if (pendingApproval() !== undefined) {
      key.preventDefault();
      if (key.ctrl && key.name === "c") {
        abortTurn();
      } else if (key.name === "y") {
        resolveApproval("once");
      } else if (key.name === "a") {
        resolveApproval("session");
      } else if (key.name === "n" || key.name === "escape") {
        resolveApproval("reject");
      }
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
        abortTurn();
        return;
      }
      if (renderer.hasSelection) {
        renderer.clearSelection();
      }
    }
  });

  async function send(text: string): Promise<void> {
    setStatus("working…");
    setBusy(true);
    setState((current) => appendUser(current, text));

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

    try {
      const result = await props.controller.turn({
        prompt: text,
        events,
        signal: controller.signal,
        approve: requestApproval,
      });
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
      const message = error instanceof Error ? error.message : String(error);
      setState((current) => appendError(current, message));
    } finally {
      rejectPendingApprovals();
      abortController = undefined;
      setBusy(false);
      setStatus("ready");
    }

    if (quitWhenIdle) {
      quitWhenIdle = false;
      props.onQuit();
      return;
    }

    const next = queued;
    queued = undefined;
    textarea?.focus();
    if (next !== undefined) {
      void send(next);
    }
  }

  function handleSubmit(): void {
    const text = textarea?.plainText.trim() ?? "";
    if (text.length === 0) {
      return;
    }
    textarea?.setText("");
    setInputLines(1);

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
      return;
    }
    if (text.startsWith("/")) {
      setState((current) =>
        appendNotice(current, `Unknown command ${text}. Try /help, /clear, or /quit.`),
      );
      return;
    }
    if (busy()) {
      queued = text;
      setStatus("queued — sends when this turn finishes");
      return;
    }
    void send(text);
  }

  return (
    <box flexDirection="column" width="100%" height="100%" backgroundColor={props.theme.bg}>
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
        {busy() ? <text fg={props.theme.muted}>working…</text> : null}
      </scrollbox>

      <box
        flexDirection="row"
        width="100%"
        flexShrink={0}
        paddingX={1}
        justifyContent="space-between"
      >
        <text fg={props.theme.muted}>
          {status()} · {props.controller.model.id} · {props.controller.sessionId} · {cwd()}
          {props.controller.branch !== undefined ? ` (${props.controller.branch})` : ""}
        </text>
        <text fg={props.theme.muted}>
          {formatTokens(usage().totalTokens)} tok{cost() !== undefined ? ` · ${cost()}` : ""}
        </text>
      </box>

      {pendingApproval() !== undefined ? (
        <box
          flexDirection="column"
          width="100%"
          flexShrink={0}
          marginX={1}
          marginBottom={1}
          paddingX={1}
          border
          borderStyle="rounded"
          borderColor={props.theme.warn}
          title=" permission required "
          titleColor={props.theme.warn}
        >
          <text fg={props.theme.fg} wrapMode="word">
            {pendingApproval()!.request.tool} · {pendingApproval()!.request.action}
          </text>
          <text fg={props.theme.muted} wrapMode="word">
            {pendingApproval()!.request.resource}
          </text>
          <text fg={props.theme.muted}>y approve once · a always (session) · n/esc reject</text>
        </box>
      ) : null}

      <box flexDirection="row" width="100%" flexShrink={0} paddingX={1}>
        <text fg={props.theme.accent}>{"> "}</text>
        <textarea
          ref={(element) => {
            textarea = element;
          }}
          flexGrow={1}
          height={inputLines()}
          initialValue=""
          placeholder="Ask sapiens to inspect the workspace…"
          focused
          onSubmit={() => handleSubmit()}
          onContentChange={() => {
            const text = textarea?.plainText ?? "";
            setInputLines(Math.min(6, Math.max(1, text.split("\n").length)));
          }}
          keyBindings={KEY_BINDINGS}
        />
      </box>

      <text fg={props.theme.muted} flexShrink={0} paddingX={1}>
        Enter send · Shift+Enter newline · Ctrl-C abort · Ctrl-D quit · Ctrl-O expand
      </text>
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
      <text fg={props.theme.fg} wrapMode="word">
        {props.entry.text}
      </text>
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
