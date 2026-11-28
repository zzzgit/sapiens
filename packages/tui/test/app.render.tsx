import { testRender } from "@opentui/solid";
import { App } from "../src/app";
import { resolveTheme } from "../src/theme";
import type { TuiController, TuiUsage } from "../src/types";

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

export interface ApprovalController extends FakeController {
  approvals: string[];
}

export function approvalController(): ApprovalController {
  const prompts: string[] = [];
  const approvals: string[] = [];
  return {
    prompts,
    approvals,
    model: { id: "mock/model", provider: "mock" },
    cwd: "/tmp/project",
    sessionId: "abc12345",
    branch: "main",
    async turn({ prompt, events, approve }) {
      prompts.push(prompt);
      events.emit("step.start", { step: 1 });
      const choice = await approve?.({
        tool: "bash",
        action: "bash",
        resource: "rm -rf build",
      });
      approvals.push(choice ?? "none");
      events.emit("text.delta", { text: `decision ${choice ?? "none"}` });
      return { text: `decision ${choice ?? "none"}`, stopReason: "model", usage: testUsage };
    },
  };
}

function app(controller: TuiController) {
  return (
    <App
      controller={controller}
      theme={resolveTheme("dark", {})}
      version="0.1.0"
      onQuit={() => {}}
    />
  );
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
  const setup = await testRender(() => app(controller), { width: 80, height: 24 });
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
    const modal = await setup.waitForFrame((frame) => frame.includes("permission required"), {
      maxPasses: 40,
    });
    setup.mockInput.pressKey("y");
    const done = await setup.waitForFrame((frame) => frame.includes("decision once"), {
      maxPasses: 40,
    });
    return { modal, done };
  } finally {
    await setup.dispose();
  }
}
