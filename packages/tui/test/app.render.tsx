import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { CapturedFrame, TreeSitterClient } from "@opentui/core";
import type { TestRendererSetup } from "@opentui/core/testing";
import { testRender } from "@opentui/solid";
import { App } from "../src/app";
import type { Clipboard, ClipboardRead, ClipboardStatus } from "../src/clipboard";
import { createPromptHistory, type PromptHistory } from "../src/history";
import { resolveTheme } from "../src/theme";
import type {
  TuiController,
  TuiForkTurn,
  TuiImageAttachment,
  TuiPermissionChoice,
  TuiSessionSnapshot,
  TuiSessionSummary,
  TuiSteerRequest,
  TuiSteerResult,
  TuiTurnRequest,
  TuiUsage,
} from "../src/types";

export const testUsage: TuiUsage = {
  inputTokens: 10,
  outputTokens: 5,
  totalTokens: 15,
  cachedInputTokens: 0,
  reasoningTokens: 0,
};

export interface FakeController extends TuiController {
  prompts: string[];
}

export function fakeController(): FakeController {
  const prompts: string[] = [];
  return {
    prompts,
    model: { id: "mock/model", provider: "mock" },
    cwd: "/tmp/project",
    sessionId: "abc12345",
    branch: "main",
    async turn({ prompt, events }) {
      prompts.push(prompt);
      events.emit("step.start", { step: 1 });
      events.emit("text.delta", { text: "I'll read it." });
      events.emit("tool.start", { id: "call-1", name: "read", input: { path: "src/index.ts" } });
      events.emit("tool.end", {
        id: "call-1",
        name: "read",
        output: "1| hello",
        durationMs: 8,
        isError: false,
      });
      events.emit("step.start", { step: 2 });
      events.emit("text.delta", { text: "Done." });
      events.emit("usage", testUsage);
      return { text: "Done.", stopReason: "model", usage: testUsage };
    },
  };
}

export interface ImageController extends FakeController {
  readonly turns: TuiTurnRequest[];
  readonly images: readonly TuiImageAttachment[][];
}

/** Records the images attached to each turn so tests can assert the paste path. */
export function imageController(): ImageController {
  const base = fakeController();
  const turns: TuiTurnRequest[] = [];
  return {
    ...base,
    model: { id: "mock/model", provider: "mock", supportsVision: true },
    get turns() {
      return turns;
    },
    get images() {
      return turns.map((turn) => [...(turn.images ?? [])]);
    },
    async turn(request) {
      turns.push(request);
      return base.turn(request);
    },
  };
}

export interface NewSessionController extends FakeController {
  readonly resets: number;
}

/** Records `/new` calls so tests can assert the controller was reset. */
export function newSessionController(): NewSessionController {
  const base = fakeController();
  let resets = 0;
  return {
    ...base,
    get resets() {
      return resets;
    },
    newSession() {
      resets += 1;
    },
  };
}

export interface ForkController extends FakeController {
  /** The turns offered in the `/fork` picker, oldest first. */
  readonly turns: readonly TuiForkTurn[];
  /** `retainMessages` of each fork request, in order. */
  readonly forks: readonly number[];
}

const FORK_CONVERSATION: TuiSessionSnapshot["messages"] = [
  { role: "user", content: "first question" },
  { role: "assistant", content: "First answer." },
  { role: "user", content: "second question" },
  { role: "assistant", content: "Second answer." },
];

/**
 * Offers two turns to fork at and replays the retained prefix, so a test can
 * watch the discarded tail leave the screen.
 */
export function forkingController(): ForkController {
  const base = fakeController();
  const forks: number[] = [];
  const turns = [
    { index: 1, retainMessages: 2, preview: "first question" },
    { index: 2, retainMessages: 4, preview: "second question" },
  ];
  return {
    ...base,
    get turns() {
      return turns;
    },
    get forks() {
      return forks;
    },
    listForkTurns() {
      return turns;
    },
    forkSession(request) {
      forks.push(request.retainMessages);
      return {
        id: "forked01",
        title: "Forked task",
        usage: testUsage,
        messages: FORK_CONVERSATION.slice(0, request.retainMessages),
      };
    },
  };
}

export interface SessionListController extends FakeController {
  readonly resumed: string[];
  readonly deleted: string[];
  readonly renamed: { id: string; title: string }[];
}

/** Lists two saved sessions and rebuilds a transcript when one is reopened. */
export function sessionListController(
  options: { currentId?: string; untitled?: boolean } = {},
): SessionListController {
  const base = fakeController();
  const resumed: string[] = [];
  const deleted: string[] = [];
  const renamed: { id: string; title: string }[] = [];
  let sessions: TuiSessionSummary[] = [
    { id: "session-one", title: "First task", updatedAt: 2_000, createdAt: iso(2_000), cwd: "/work/sapiens" },
    { id: "session-two", title: "Second task", updatedAt: 1_000, createdAt: iso(1_000), cwd: "/work/sapiens" },
    ...(options.untitled === true
      ? [{ id: "session-new", updatedAt: 500, createdAt: iso(500), cwd: "/work/rewound-project" }]
      : []),
  ];
  return {
    ...base,
    ...(options.currentId !== undefined ? { sessionId: options.currentId } : {}),
    get resumed() {
      return resumed;
    },
    get deleted() {
      return deleted;
    },
    get renamed() {
      return renamed;
    },
    listSessions() {
      return sessions;
    },
    resumeSession(id) {
      resumed.push(id);
      const session = sessions.find((item) => item.id === id);
      return {
        id,
        title: session?.title,
        usage: testUsage,
        messages: [
          { role: "user", content: `saved question ${id}` },
          { role: "assistant", content: `Reopened ${session?.title ?? id}.` },
        ],
      };
    },
    deleteSession(id) {
      deleted.push(id);
      sessions = sessions.filter((session) => session.id !== id);
    },
    renameSession(id, title) {
      renamed.push({ id, title });
      sessions = sessions.map((session) =>
        session.id === id ? { ...session, title } : session,
      );
    },
  };
}

export function bashController(): FakeController {
  const prompts: string[] = [];
  return {
    prompts,
    model: { id: "mock/model", provider: "mock" },
    cwd: "/tmp/project",
    sessionId: "abc12345",
    branch: "main",
    async turn({ prompt, events }) {
      prompts.push(prompt);
      events.emit("step.start", { step: 1 });
      events.emit("tool.start", {
        id: "call-1",
        name: "bash",
        input: { command: "find . -name '*.md' | wc -l", description: "Count markdown files" },
      });
      events.emit("tool.end", {
        id: "call-1",
        name: "bash",
        output: "4",
        durationMs: 5,
        isError: false,
      });
      events.emit("text.delta", { text: "Done." });
      events.emit("usage", testUsage);
      return { text: "Done.", stopReason: "model", usage: testUsage };
    },
  };
}

/** One successful read and one failing bash call, for collapsed-call rendering. */
export function mixedToolController(): FakeController {
  const prompts: string[] = [];
  return {
    prompts,
    model: { id: "mock/model", provider: "mock" },
    cwd: "/tmp/project",
    sessionId: "abc12345",
    branch: "main",
    async turn({ prompt, events }) {
      prompts.push(prompt);
      events.emit("step.start", { step: 1 });
      events.emit("tool.start", { id: "call-1", name: "read", input: { path: "src/index.ts" } });
      events.emit("tool.end", {
        id: "call-1",
        name: "read",
        output: "1| hello",
        durationMs: 8,
        isError: false,
      });
      events.emit("tool.start", { id: "call-2", name: "bash", input: { command: "false" } });
      events.emit("tool.end", {
        id: "call-2",
        name: "bash",
        output: "boom: exit 1",
        durationMs: 3,
        isError: true,
      });
      events.emit("text.delta", { text: "Done." });
      events.emit("usage", testUsage);
      return { text: "Done.", stopReason: "model", usage: testUsage };
    },
  };
}

export interface EditingController extends FakeController {
  release(): void;
}

export function editingController(): EditingController {
  const prompts: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  return {
    prompts,
    release: () => release(),
    model: { id: "mock/model", provider: "mock" },
    cwd: "/tmp/project",
    sessionId: "abc12345",
    branch: "main",
    async turn({ prompt, events }) {
      prompts.push(prompt);
      events.emit("step.start", { step: 1 });
      events.emit("text.delta", { text: "Updating the file." });
      events.emit("tool.start", {
        id: "call-1",
        name: "edit",
        input: { path: "src/index.ts", oldString: "a", newString: "b" },
      });
      await gate;
      events.emit("tool.end", {
        id: "call-1",
        name: "edit",
        output: "Edited src/index.ts",
        durationMs: 5,
        isError: false,
      });
      events.emit("usage", testUsage);
      return { text: "Edited.", stopReason: "model", usage: testUsage };
    },
  };
}

/** Applies the disk effect a fake mutating tool would have, like the real tool. */
function iso(millis: number): string {
  return new Date(millis).toISOString();
}

function fakeWrite(cwd: string, path: string, content: string): void {
  const target = join(cwd, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
}

export function modifiedFilesController(cwd: string): FakeController {
  const prompts: string[] = [];
  return {
    prompts,
    model: { id: "mock/model", provider: "mock" },
    cwd,
    sessionId: "abc12345",
    branch: "main",
    async turn({ prompt, events }) {
      prompts.push(prompt);
      events.emit("step.start", { step: 1 });
      events.emit("tool.start", {
        id: "call-1",
        name: "edit",
        input: { path: "src/index.ts", oldString: "a", newString: "b" },
      });
      fakeWrite(cwd, "src/index.ts", "b");
      events.emit("tool.end", {
        id: "call-1",
        name: "edit",
        output: "Edited src/index.ts",
        durationMs: 5,
        isError: false,
      });
      events.emit("tool.start", {
        id: "call-2",
        name: "write",
        input: { path: join(cwd, "src/new.ts"), content: "x" },
      });
      fakeWrite(cwd, "src/new.ts", "x");
      events.emit("tool.end", {
        id: "call-2",
        name: "write",
        output: "Wrote src/new.ts (1 bytes).",
        durationMs: 4,
        isError: false,
      });
      events.emit("tool.start", {
        id: "call-3",
        name: "edit",
        input: { path: "src/index.ts", oldString: "b", newString: "c" },
      });
      fakeWrite(cwd, "src/index.ts", "c");
      events.emit("tool.end", {
        id: "call-3",
        name: "edit",
        output: "Edited src/index.ts",
        durationMs: 4,
        isError: false,
      });
      events.emit("tool.start", {
        id: "call-4",
        name: "edit",
        input: { path: "src/broken.ts", oldString: "z", newString: "y" },
      });
      events.emit("tool.end", {
        id: "call-4",
        name: "edit",
        output: "Error: oldString was not found",
        durationMs: 3,
        isError: true,
      });
      events.emit("text.delta", { text: "Done." });
      events.emit("usage", testUsage);
      return { text: "Done.", stopReason: "model", usage: testUsage };
    },
  };
}

/**
 * Creates a file, then deletes it in the same turn — what an agent does with
 * `write` followed by `bash rm` — so the sidebar has to drop the dead path.
 */
export function deletedFileController(cwd: string): FakeController {
  const prompts: string[] = [];
  const doomed = join(cwd, "src/scratch.ts");
  return {
    prompts,
    model: { id: "mock/model", provider: "mock" },
    cwd,
    sessionId: "abc12345",
    branch: "main",
    async turn({ prompt, events }) {
      prompts.push(prompt);
      events.emit("step.start", { step: 1 });
      events.emit("tool.start", {
        id: "call-1",
        name: "write",
        input: { path: "src/keep.ts", content: "y" },
      });
      fakeWrite(cwd, "src/keep.ts", "y");
      events.emit("tool.end", {
        id: "call-1",
        name: "write",
        output: "Wrote src/keep.ts (1 bytes).",
        durationMs: 4,
        isError: false,
      });
      events.emit("tool.start", {
        id: "call-2",
        name: "write",
        input: { path: "src/scratch.ts", content: "x" },
      });
      fakeWrite(cwd, "src/scratch.ts", "x");
      events.emit("tool.end", {
        id: "call-2",
        name: "write",
        output: "Wrote src/scratch.ts (1 bytes).",
        durationMs: 4,
        isError: false,
      });
      events.emit("tool.start", {
        id: "call-3",
        name: "bash",
        input: { command: "rm src/scratch.ts" },
      });
      rmSync(doomed, { force: true });
      events.emit("tool.end", {
        id: "call-3",
        name: "bash",
        output: "",
        durationMs: 2,
        isError: false,
      });
      events.emit("text.delta", { text: "Done." });
      events.emit("usage", testUsage);
      return { text: "Done.", stopReason: "model", usage: testUsage };
    },
  };
}

/**
 * Edits a pre-existing file and then edits it back to its original text, while
 * creating another file so the section still renders: the restored file must
 * not be listed.
 */
export function restoredFileController(cwd: string): FakeController {
  const prompts: string[] = [];
  return {
    prompts,
    model: { id: "mock/model", provider: "mock" },
    cwd,
    sessionId: "abc12345",
    branch: "main",
    async turn({ prompt, events }) {
      prompts.push(prompt);
      events.emit("step.start", { step: 1 });
      events.emit("tool.start", {
        id: "call-1",
        name: "edit",
        input: { path: "src/config.ts", oldString: "x", newString: "y" },
      });
      fakeWrite(cwd, "src/config.ts", "y");
      events.emit("tool.end", {
        id: "call-1",
        name: "edit",
        output: "Edited src/config.ts: replaced 1 occurrence.",
        durationMs: 5,
        isError: false,
      });
      events.emit("tool.start", {
        id: "call-2",
        name: "edit",
        input: { path: "src/config.ts", oldString: "y", newString: "x" },
      });
      fakeWrite(cwd, "src/config.ts", "x");
      events.emit("tool.end", {
        id: "call-2",
        name: "edit",
        output: "Edited src/config.ts: replaced 1 occurrence.",
        durationMs: 4,
        isError: false,
      });
      events.emit("tool.start", {
        id: "call-3",
        name: "write",
        input: { path: "src/other.ts", content: "x" },
      });
      fakeWrite(cwd, "src/other.ts", "x");
      events.emit("tool.end", {
        id: "call-3",
        name: "write",
        output: "Wrote src/other.ts (1 bytes).",
        durationMs: 4,
        isError: false,
      });
      events.emit("text.delta", { text: "Done." });
      events.emit("usage", testUsage);
      return { text: "Done.", stopReason: "model", usage: testUsage };
    },
  };
}

export function todosController(status: "mixed" | "done" = "mixed"): FakeController {
  const prompts: string[] = [];
  const todos =
    status === "done"
      ? [
          { content: "Write the parser", status: "completed" },
          { content: "Add tests", status: "completed" },
        ]
      : [
          { content: "Write the parser", status: "completed" },
          { content: "Add sidebar tests", status: "in_progress" },
          { content: "Record it in the changelog", status: "pending" },
        ];
  return {
    prompts,
    model: { id: "mock/model", provider: "mock" },
    cwd: "/tmp/project",
    sessionId: "abc12345",
    branch: "main",
    async turn({ prompt, events }) {
      prompts.push(prompt);
      events.emit("step.start", { step: 1 });
      events.emit("tool.start", { id: "call-1", name: "todo", input: { todos } });
      events.emit("tool.end", {
        id: "call-1",
        name: "todo",
        output: "2 pending",
        durationMs: 2,
        isError: false,
      });
      events.emit("text.delta", { text: "Done." });
      events.emit("usage", testUsage);
      return { text: "Done.", stopReason: "model", usage: testUsage };
    },
  };
}

export function titleController(): FakeController {
  const base = fakeController();
  return {
    ...base,
    async turn(request) {
      const result = await base.turn(request);
      return { ...result, title: "Inspect source" };
    },
  };
}

export const markdownText = [
  "# Heading",
  "",
  "Some **bold** text, a [link](https://example.com), and `inline code`.",
  "",
  "- one",
  "- two",
  "",
  "```ts",
  "const x = 1;",
  "function add(a: number, b: number) { return a + b; }",
  "```",
].join("\n");

export function markdownController(): FakeController {
  const prompts: string[] = [];
  return {
    prompts,
    model: { id: "mock/model", provider: "mock" },
    cwd: "/tmp/project",
    sessionId: "abc12345",
    branch: "main",
    async turn({ prompt, events }) {
      prompts.push(prompt);
      events.emit("step.start", { step: 1 });
      events.emit("text.delta", { text: markdownText.slice(0, 40) });
      events.emit("text.delta", { text: markdownText.slice(40) });
      events.emit("usage", testUsage);
      return { text: markdownText, stopReason: "model", usage: testUsage };
    },
  };
}

export interface AbortableController extends FakeController {
  readonly turns: number;
  readonly aborts: number;
  readonly resets: number;
  readonly forks: number;
}

export function abortableController(): AbortableController {
  const prompts: string[] = [];
  let turns = 0;
  let aborts = 0;
  let resets = 0;
  let forks = 0;
  return {
    prompts,
    get turns() {
      return turns;
    },
    get aborts() {
      return aborts;
    },
    get resets() {
      return resets;
    },
    get forks() {
      return forks;
    },
    newSession() {
      resets += 1;
    },
    forkSession() {
      forks += 1;
      return { id: "fork1234", usage: testUsage, messages: [] };
    },
    model: { id: "mock/model", provider: "mock" },
    cwd: "/tmp/project",
    sessionId: "abc12345",
    branch: "main",
    async turn({ prompt, events, signal }) {
      prompts.push(prompt);
      turns += 1;
      const text = turns === 1 ? "First done." : "Second turn.";
      events.emit("text.delta", { text });
      if (turns === 1) {
        events.emit("usage", testUsage);
        return { text, stopReason: "model", usage: testUsage };
      }
      return new Promise((resolve) => {
        const finish = (): void => {
          aborts += 1;
          resolve({ text, stopReason: "aborted", usage: testUsage });
        };
        if (signal.aborted) {
          finish();
          return;
        }
        signal.addEventListener("abort", finish, { once: true });
      });
    },
  };
}

export interface SteeringController extends FakeController {
  readonly steered: TuiSteerRequest[];
  deliverSteering(step?: number): void;
  rejectSteering(reason?: string): void;
  release(): void;
}

/** Holds a turn open until released so tests can inject input mid-turn. */
export function steeringController(): SteeringController {
  const prompts: string[] = [];
  const steered: TuiSteerRequest[] = [];
  const pending: {
    request: TuiSteerRequest;
    resolve: (result: TuiSteerResult) => void;
  }[] = [];
  let eventsRef: TuiTurnRequest["events"] | undefined;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });

  return {
    prompts,
    get steered() {
      return steered;
    },
    release: () => release(),
    model: { id: "mock/model", provider: "mock" },
    cwd: "/tmp/project",
    sessionId: "abc12345",
    branch: "main",
    async steer(request) {
      steered.push(request);
      return new Promise<TuiSteerResult>((resolve) => {
        pending.push({ request, resolve });
      });
    },
    deliverSteering(step = 2) {
      for (const { request, resolve } of pending.splice(0)) {
        eventsRef?.emit("steering.delivered", { id: request.id, step });
        resolve({ delivered: true, step });
      }
    },
    rejectSteering(reason = "finished") {
      for (const { resolve } of pending.splice(0)) {
        resolve({ delivered: false, reason });
      }
    },
    async turn({ prompt, events, signal }) {
      prompts.push(prompt);
      eventsRef = events;
      events.emit("step.start", { step: 1 });
      events.emit("tool.start", {
        id: "call-1",
        name: "read",
        input: { path: "src/index.ts" },
      });
      const aborted = new Promise<void>((resolve) => {
        if (signal.aborted) {
          resolve();
          return;
        }
        signal.addEventListener("abort", () => resolve(), { once: true });
      });
      await Promise.race([gate, aborted]);
      if (signal.aborted) {
        for (const { resolve } of pending.splice(0)) {
          resolve({ delivered: false, reason: "aborted" });
        }
        return { text: "", stopReason: "aborted", usage: testUsage };
      }
      events.emit("tool.end", {
        id: "call-1",
        name: "read",
        output: "1| hello",
        durationMs: 8,
        isError: false,
      });
      events.emit("text.delta", { text: "Done." });
      events.emit("usage", testUsage);
      return { text: "Done.", stopReason: "model", usage: testUsage };
    },
  };
}

export interface ApprovalController extends FakeController {
  approvals: string[];
}

export function approvalController(): ApprovalController {
  const prompts: string[] = [];
  const approvals: string[] = [];
  const pending = new Map<string, (choice: TuiPermissionChoice) => void>();
  return {
    prompts,
    approvals,
    model: { id: "mock/model", provider: "mock" },
    cwd: "/tmp/project",
    sessionId: "abc12345",
    branch: "main",
    replyPermission(id, choice) {
      approvals.push(choice);
      const resolve = pending.get(id);
      pending.delete(id);
      resolve?.(choice);
    },
    async turn({ prompt, events }) {
      prompts.push(prompt);
      events.emit("step.start", { step: 1 });
      const id = "per_1";
      const choice = await new Promise<TuiPermissionChoice>((resolve) => {
        pending.set(id, resolve);
        events.emit("permission.request", {
          id,
          tool: "bash",
          action: "shell",
          resources: ["rm -rf build"],
          save: ["rm *"],
        });
      });
      events.emit("permission.result", {
        id,
        tool: "bash",
        action: "shell",
        resources: ["rm -rf build"],
        approval: choice,
        approved: choice !== "reject",
      });
      events.emit("text.delta", { text: `decision ${choice}` });
      return { text: `decision ${choice}`, stopReason: "model", usage: testUsage };
    },
  };
}

export interface AppTestOptions {
  treeSitterClient?: TreeSitterClient;
  clipboard?: Clipboard;
  env?: Record<string, string | undefined>;
  history?: PromptHistory;
  onQuit?: () => void;
}

export interface CaptureClipboard extends Clipboard {
  writes: string[];
  status: ClipboardStatus;
}

export function captureClipboard(
  options: {
    feedback?: boolean;
    status?: ClipboardStatus;
    read?: () => Promise<ClipboardRead | undefined>;
  } = {},
): CaptureClipboard {
  const writes: string[] = [];
  return {
    writes,
    feedback: options.feedback ?? true,
    status: options.status ?? "terminal",
    write(text: string) {
      writes.push(text);
      return this.status;
    },
    read() {
      return options.read?.() ?? Promise.resolve(undefined);
    },
  };
}

function app(controller: TuiController, options: AppTestOptions = {}) {
  return (
    <App
      controller={controller}
      theme={resolveTheme("dark", {})}
      version="0.1.0"
      onQuit={options.onQuit ?? (() => {})}
      {...(options.treeSitterClient !== undefined
        ? { treeSitterClient: options.treeSitterClient }
        : {})}
      {...(options.clipboard !== undefined ? { clipboard: options.clipboard } : {})}
      {...(options.env !== undefined ? { env: options.env } : {})}
      history={options.history ?? createPromptHistory({ persist: false })}
    />
  );
}

export async function renderApp(
  controller: TuiController,
  options: AppTestOptions = {},
  size: { width: number; height: number } = { width: 80, height: 32 },
): Promise<TestRendererSetup> {
  const setup = await testRender(() => app(controller, options), { ...size, exitOnCtrlC: false });
  await setup.flush();
  return setup;
}

export async function renderShell(controller: TuiController): Promise<string> {
  const setup = await testRender(() => app(controller), { width: 80, height: 24 });
  try {
    await setup.flush();
    return setup.captureCharFrame();
  } finally {
    await setup.dispose();
  }
}

export async function renderConversation(controller: FakeController): Promise<string> {
  const setup = await testRender(() => app(controller), { width: 80, height: 32 });
  try {
    await setup.flush();
    await setup.mockInput.typeText("inspect src");
    setup.mockInput.pressEnter();
    await setup.waitFor(() => controller.prompts.length > 0);
    return await setup.waitForFrame((frame) => frame.includes("Done."), { maxPasses: 40 });
  } finally {
    await setup.dispose();
  }
}

export async function renderConversationSpans(controller: FakeController): Promise<CapturedFrame> {
  const setup = await testRender(() => app(controller), { width: 80, height: 32 });
  try {
    await setup.flush();
    await setup.mockInput.typeText("inspect src");
    setup.mockInput.pressEnter();
    await setup.waitFor(() => controller.prompts.length > 0);
    await setup.waitForFrame((frame) => frame.includes("Done."), { maxPasses: 40 });
    await setup.waitForVisualIdle({ quietFrames: 2, maxFrames: 40 });
    return setup.captureSpans();
  } finally {
    await setup.dispose();
  }
}

export async function renderWide(controller: FakeController): Promise<string> {
  const setup = await testRender(() => app(controller), { width: 140, height: 40 });
  try {
    await setup.flush();
    return setup.captureCharFrame();
  } finally {
    await setup.dispose();
  }
}

export async function renderWideConversation(controller: FakeController): Promise<string> {
  const setup = await testRender(() => app(controller), { width: 140, height: 40 });
  try {
    await setup.flush();
    await setup.mockInput.typeText("inspect src");
    setup.mockInput.pressEnter();
    await setup.waitFor(() => controller.prompts.length > 0);
    return await setup.waitForFrame((frame) => frame.includes("Inspect source"), {
      maxPasses: 60,
    });
  } finally {
    await setup.dispose();
  }
}

async function renderModifiedFilesResult(
  controller: FakeController,
): Promise<{ frame: string; spans: CapturedFrame }> {
  const setup = await testRender(() => app(controller), { width: 140, height: 40 });
  try {
    await setup.flush();
    await setup.mockInput.typeText("change files");
    setup.mockInput.pressEnter();
    await setup.waitFor(() => controller.prompts.length > 0);
    const frame = await setup.waitForFrame(
      (frame) => frame.includes("Modified files") && frame.includes("Done."),
      { maxPasses: 60 },
    );
    await setup.waitForVisualIdle({ quietFrames: 2, maxFrames: 60 });
    return { frame, spans: setup.captureSpans() };
  } finally {
    await setup.dispose();
  }
}

/** Runs a render against a throwaway project whose files exist on disk. */
async function withProject<T>(
  files: readonly string[],
  run: (cwd: string) => Promise<T>,
): Promise<T> {
  const root = mkdtempSync(join(tmpdir(), "sapiens-tui-"));
  try {
    for (const file of files) {
      const target = join(root, file);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, "x");
    }
    return await run(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

export async function renderWideModifiedFiles(): Promise<string> {
  return withProject(["src/index.ts"], async (cwd) =>
    (await renderModifiedFilesResult(modifiedFilesController(cwd))).frame,
  );
}

export async function renderWideModifiedFilesSpans(): Promise<CapturedFrame> {
  return withProject(["src/index.ts"], async (cwd) =>
    (await renderModifiedFilesResult(modifiedFilesController(cwd))).spans,
  );
}

export async function renderWideDeletedFile(): Promise<string> {
  return withProject(["src/keep.ts"], async (cwd) =>
    (await renderModifiedFilesResult(deletedFileController(cwd))).frame,
  );
}

export async function renderWideRestoredFile(): Promise<string> {
  return withProject(["src/config.ts"], async (cwd) =>
    (await renderModifiedFilesResult(restoredFileController(cwd))).frame,
  );
}

async function renderTodosResult(
  controller: FakeController,
): Promise<{ frame: string; spans: CapturedFrame }> {
  const setup = await testRender(() => app(controller), { width: 140, height: 40 });
  try {
    await setup.flush();
    await setup.mockInput.typeText("plan the work");
    setup.mockInput.pressEnter();
    await setup.waitFor(() => controller.prompts.length > 0);
    const frame = await setup.waitForFrame((value) => value.includes("Done."), {
      maxPasses: 60,
    });
    await setup.waitForVisualIdle({ quietFrames: 2, maxFrames: 60 });
    return { frame, spans: setup.captureSpans() };
  } finally {
    await setup.dispose();
  }
}

export async function renderWideTodos(controller: FakeController): Promise<string> {
  return (await renderTodosResult(controller)).frame;
}

export async function renderWideTodosSpans(controller: FakeController): Promise<CapturedFrame> {
  return (await renderTodosResult(controller)).spans;
}

async function renderMarkdownResult(
  controller: FakeController,
  treeSitterClient?: TreeSitterClient,
): Promise<{ frame: string; spans: CapturedFrame }> {
  const setup = await testRender(() => app(controller, { treeSitterClient }), {
    width: 80,
    height: 40,
  });
  try {
    await setup.flush();
    await setup.mockInput.typeText("show markdown");
    setup.mockInput.pressEnter();
    await setup.waitFor(() => controller.prompts.length > 0);
    await setup.waitForFrame((value) => value.includes("const x = 1;"), {
      maxPasses: 80,
    });
    await setup.waitForVisualIdle({ quietFrames: 2, maxFrames: 80 });
    return { frame: setup.captureCharFrame(), spans: setup.captureSpans() };
  } finally {
    await setup.dispose();
  }
}

export async function renderMarkdown(
  controller: FakeController,
  treeSitterClient?: TreeSitterClient,
): Promise<string> {
  return (await renderMarkdownResult(controller, treeSitterClient)).frame;
}

export async function renderMarkdownSpans(
  controller: FakeController,
  treeSitterClient?: TreeSitterClient,
): Promise<CapturedFrame> {
  return (await renderMarkdownResult(controller, treeSitterClient)).spans;
}

export interface ApprovalFrames {
  modal: string;
  done: string;
}

export async function renderApproval(controller: ApprovalController): Promise<ApprovalFrames> {
  const setup = await testRender(() => app(controller), { width: 80, height: 24 });
  try {
    await setup.flush();
    await setup.mockInput.typeText("clean build");
    setup.mockInput.pressEnter();
    const modal = await setup.waitForFrame((frame) => frame.includes("Permission required"), {
      maxPasses: 40,
    });
    setup.mockInput.pressEnter();
    const done = await setup.waitForFrame((frame) => frame.includes("decision once"), {
      maxPasses: 40,
    });
    return { modal, done };
  } finally {
    await setup.dispose();
  }
}
