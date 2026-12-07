import { describe, expect, test } from "bun:test";
import type { Renderable, ScrollBoxRenderable } from "@opentui/core";
import type { TestRendererSetup } from "@opentui/core/testing";
import { ensureSolidTransformPlugin } from "@opentui/solid/bun-plugin";

ensureSolidTransformPlugin();

async function dragNeedle(
  setup: TestRendererSetup,
  frame: string,
  needle: string,
  length = needle.length,
): Promise<void> {
  const lines = frame.split("\n");
  const row = lines.findIndex((line) => line.includes(needle));
  if (row < 0) {
    throw new Error(`frame does not contain ${needle}`);
  }
  const col = lines[row]!.indexOf(needle);
  await setup.mockMouse.drag(col, row, col + length, row);
  await setup.flush();
}

async function renderDoneConversation(
  controller: import("./app.render").FakeController,
  clipboard: import("./app.render").CaptureClipboard,
): Promise<{ setup: TestRendererSetup; frame: string }> {
  const { renderApp } = await import("./app.render");
  const setup = await renderApp(controller, { clipboard });
  await setup.mockInput.typeText("inspect src");
  setup.mockInput.pressEnter();
  await setup.waitFor(() => controller.prompts.length > 0);
  const frame = await setup.waitForFrame((value) => value.includes("Done."), { maxPasses: 60 });
  await setup.waitForVisualIdle({ quietFrames: 2, maxFrames: 40 });
  return { setup, frame };
}

/** Every renderable under `node`, so a test can locate a box by the text inside it. */
function descendants(node: Renderable): Renderable[] {
  const children = node.getChildren() as unknown as Renderable[];
  return children.flatMap((child) => [child, ...descendants(child)]);
}

function renderedText(node: Renderable): string {
  return [node, ...descendants(node)]
    .map((child) => (child as { plainText?: string }).plainText)
    .filter((text): text is string => typeof text === "string")
    .join("\n");
}

describe("App", () => {
  test("renders the transcript and prompt model info without an idle status", async () => {
    const { fakeController, renderShell } = await import("./app.render");
    const frame = await renderShell(fakeController());
    expect(frame).toContain("Sapiens 0.1.0");
    expect(frame).not.toContain("ready");
    expect(frame).toContain("model mock");
    expect(frame).toContain("Ask anything");
  });

  test("clicking any part of the prompt card focuses the input", async () => {
    const { fakeController, renderApp } = await import("./app.render");
    const setup = await renderApp(fakeController());
    try {
      await setup.flush();
      const lines = setup.captureCharFrame().split("\n");
      const inputRow = lines.findIndex((line) => line.includes("Ask anything"));
      expect(inputRow).toBeGreaterThan(0);

      await setup.mockMouse.click(10, 3);
      await setup.flush();
      expect(setup.renderer.currentFocusedRenderable?.constructor.name).not.toBe(
        "TextareaRenderable",
      );

      // Padding rows above and below the textarea line are part of the same card.
      for (const row of [inputRow - 1, inputRow + 1, inputRow + 2]) {
        await setup.mockMouse.click(10, 3);
        await setup.flush();
        await setup.mockMouse.click(10, row);
        await setup.flush();
        expect(setup.renderer.currentFocusedRenderable?.constructor.name).toBe(
          "TextareaRenderable",
        );
      }

      setup.mockInput.typeText("focus works");
      await setup.flush();
      expect(setup.captureCharFrame()).toContain("focus works");
    } finally {
      await setup.dispose();
    }
  });

  test("shows the working status and interrupt hint below the prompt while busy", async () => {
    const { abortableController, renderApp } = await import("./app.render");
    const controller = abortableController();
    const setup = await renderApp(controller);
    try {
      await setup.mockInput.typeText("one");
      setup.mockInput.pressEnter();
      await setup.waitForFrame((value) => value.includes("First done."), { maxPasses: 60 });

      await setup.mockInput.typeText("two");
      setup.mockInput.pressEnter();
      const frame = await setup.waitForFrame(
        (value) => value.includes("Working") && value.includes("esc interrupt"),
      );
      // The busy label cycles its trailing dots, so assert the word plus 0–3 dots.
      expect(frame).toMatch(/Working\.{0,3}/);
      expect(frame).toContain("esc interrupt");
    } finally {
      setup.mockInput.pressCtrlC();
      await setup.dispose();
    }
  });

  test("injects input submitted during a turn at the next step boundary", async () => {
    const { steeringController, renderApp } = await import("./app.render");
    const controller = steeringController();
    const setup = await renderApp(controller);
    try {
      await setup.mockInput.typeText("start work");
      setup.mockInput.pressEnter();
      await setup.waitForFrame((value) => value.includes("Working"), { maxPasses: 60 });

      await setup.mockInput.typeText("use tabs");
      setup.mockInput.pressEnter();
      const queued = await setup.waitForFrame(
        (value) => value.includes("queued — injects between tool steps"),
        { maxPasses: 60 },
      );
      // The transcript waits for the step boundary instead of splitting the
      // in-flight response.
      expect(queued).not.toContain("use tabs");
      expect(controller.steered.map((steer) => steer.prompt)).toEqual(["use tabs"]);

      controller.deliverSteering();
      const delivered = await setup.waitForFrame(
        (value) =>
          value.includes("use tabs") && !value.includes("injects between tool steps"),
        { maxPasses: 60 },
      );
      expect(delivered).toContain("use tabs");

      controller.release();
      await setup.waitForFrame((value) => value.includes("Done."), { maxPasses: 60 });
      expect(controller.prompts).toEqual(["start work"]);
    } finally {
      controller.release();
      await setup.dispose();
    }
  });

  test("queues a follow-up when the turn ends before injection", async () => {
    const { steeringController, renderApp } = await import("./app.render");
    const controller = steeringController();
    const setup = await renderApp(controller);
    try {
      await setup.mockInput.typeText("start work");
      setup.mockInput.pressEnter();
      await setup.waitForFrame((value) => value.includes("Working"), { maxPasses: 60 });

      await setup.mockInput.typeText("use tabs");
      setup.mockInput.pressEnter();
      await setup.waitFor(() => controller.steered.length > 0);

      controller.rejectSteering("finished");
      await setup.waitForFrame((value) => value.includes("queued as a follow-up"), {
        maxPasses: 60,
      });

      controller.release();
      await setup.waitFor(() => controller.prompts.length === 2);
      expect(controller.prompts).toEqual(["start work", "use tabs"]);
    } finally {
      controller.release();
      await setup.dispose();
    }
  });

  test("restores a queued message and does not send it after an interrupt", async () => {
    const { steeringController, renderApp } = await import("./app.render");
    const controller = steeringController();
    const setup = await renderApp(controller);
    try {
      await setup.mockInput.typeText("start work");
      setup.mockInput.pressEnter();
      await setup.waitForFrame((value) => value.includes("Working"), { maxPasses: 60 });

      await setup.mockInput.typeText("use tabs");
      setup.mockInput.pressEnter();
      await setup.waitFor(() => controller.steered.length > 0);

      setup.mockInput.pressCtrlC();
      await setup.waitForFrame((value) => value.includes("interrupted"), {
        maxPasses: 60,
      });
      await setup.flush();

      expect(controller.prompts).toEqual(["start work"]);
      expect(setup.captureCharFrame()).toContain("use tabs");
    } finally {
      controller.release();
      await setup.dispose();
    }
  });

  test("shows an inline permission panel and approves with enter", async () => {
    const { approvalController, renderApproval } = await import("./app.render");
    const controller = approvalController();
    const frames = await renderApproval(controller);

    expect(frames.modal).toContain("Permission required");
    expect(frames.modal).toContain("Shell command");
    expect(frames.modal).toContain("$ rm -rf build");
    expect(frames.modal).toContain("Allow once");
    expect(frames.modal).toContain("Allow always");
    expect(frames.modal).toContain("Reject");
    expect(frames.modal).toContain("enter confirm");
    expect(controller.approvals).toEqual(["once"]);
    expect(frames.done).toContain("decision once");
  });

  test("renders assistant markdown and code fences without raw syntax", async () => {
    const { markdownController, renderMarkdown } = await import("./app.render");
    const { MockTreeSitterClient } = await import("@opentui/core/testing");
    const client = new MockTreeSitterClient({ autoResolveTimeout: 1 });
    client.setMockResult({ highlights: [[0, 5, "keyword"]] });

    try {
      const frame = await renderMarkdown(markdownController(), client);
      expect(frame).toContain("Heading");
      expect(frame).toContain("bold");
      expect(frame).toContain("link");
      expect(frame).toContain("one");
      expect(frame).toContain("const x = 1;");
      expect(frame).toContain("function add");
      expect(frame).not.toContain("```");
      expect(frame).not.toContain("**bold**");
    } finally {
      await client.destroy();
    }
  });

  test("applies theme syntax colours to fenced code", async () => {
    const { markdownController, renderMarkdownSpans } = await import("./app.render");
    const { resolveTheme } = await import("../src/theme");
    const { parseColor } = await import("@opentui/core");
    const { MockTreeSitterClient } = await import("@opentui/core/testing");
    const client = new MockTreeSitterClient({ autoResolveTimeout: 1 });
    client.setMockResult({ highlights: [[0, 5, "keyword"]] });

    try {
      const spans = await renderMarkdownSpans(markdownController(), client);
      const keyword = spans.lines
        .flatMap((line) => line.spans)
        .find((span) => span.text.includes("const"));
      expect(keyword).toBeDefined();
      const accent = resolveTheme("dark", {}).accent;
      expect(accent).toBeDefined();
      expect(keyword!.fg.equals(parseColor(accent!))).toBe(true);
    } finally {
      await client.destroy();
    }
  });

  test("sends a prompt and renders streamed text and tool cards", async () => {
    const { fakeController, renderConversation } = await import("./app.render");
    const controller = fakeController();
    const frame = await renderConversation(controller);

    expect(controller.prompts).toEqual(["inspect src"]);
    expect(frame).toContain("inspect src");
    expect(frame).toContain("I'll read it.");
    expect(frame).toContain("Read src/index.ts");
    expect(frame).toContain("src/index.ts");
    expect(frame).toContain("Done.");
    expect(frame).toContain("15 tok");
  });

  test("Ctrl-V attaches a clipboard image and sends it with the prompt", async () => {
    const { captureClipboard, imageController, renderApp } = await import("./app.render");
    const controller = imageController();
    const image = { mimeType: "image/png", data: "AAAA", bytes: 4 };
    const clipboard = captureClipboard({ read: async () => ({ kind: "image", image }) });
    const setup = await renderApp(controller, { clipboard });
    try {
      setup.mockInput.pressKey("v", { ctrl: true });
      const attached = await setup.waitForFrame((value) => value.includes("PNG image"), {
        maxPasses: 60,
      });
      expect(attached).toContain("PNG image");

      await setup.mockInput.typeText("what is this");
      setup.mockInput.pressEnter();
      await setup.waitFor(() => controller.turns.length > 0);
      expect(controller.prompts).toEqual(["what is this"]);
      expect(controller.images[0]).toEqual([image]);
    } finally {
      await setup.dispose();
    }
  });

  test("only the remove label drops an attachment", async () => {
    const { captureClipboard, imageController, renderApp } = await import("./app.render");
    const controller = imageController();
    const clipboard = captureClipboard({
      read: async () => ({
        kind: "image",
        image: { mimeType: "image/png", data: "AAAA", bytes: 4 },
      }),
    });
    const setup = await renderApp(controller, { clipboard });
    try {
      setup.mockInput.pressKey("v", { ctrl: true });
      const frame = await setup.waitForFrame((value) => value.includes("PNG image"), {
        maxPasses: 60,
      });

      const labelRow = frame.split("\n").findIndex((line) => line.includes("PNG image"));
      const labelCol = frame.split("\n")[labelRow]!.indexOf("PNG image");
      await setup.mockMouse.click(labelCol, labelRow);
      await setup.flush();
      expect(setup.captureCharFrame()).toContain("remove");

      const after = setup.captureCharFrame();
      const removeRow = after.split("\n").findIndex((line) => line.includes("PNG image"));
      const removeCol = after.split("\n")[removeRow]!.indexOf("remove");
      await setup.mockMouse.click(removeCol, removeRow);
      await setup.flush();
      expect(setup.captureCharFrame()).not.toContain("remove");
    } finally {
      await setup.dispose();
    }
  });

  test("Ctrl-V inserts clipboard text into the prompt", async () => {
    const { captureClipboard, fakeController, renderApp } = await import("./app.render");
    const controller = fakeController();
    const clipboard = captureClipboard({
      read: async () => ({ kind: "text", text: "pasted text" }),
    });
    const setup = await renderApp(controller, { clipboard });
    try {
      setup.mockInput.pressKey("v", { ctrl: true });
      const frame = await setup.waitForFrame((value) => value.includes("pasted text"), {
        maxPasses: 60,
      });
      expect(frame).toContain("pasted text");
    } finally {
      await setup.dispose();
    }
  });

  test("rejects an image when the model does not support vision", async () => {
    const { captureClipboard, fakeController, renderApp } = await import("./app.render");
    const controller = fakeController();
    const clipboard = captureClipboard({
      read: async () => ({
        kind: "image",
        image: { mimeType: "image/png", data: "AAAA", bytes: 4 },
      }),
    });
    const setup = await renderApp(controller, { clipboard });
    try {
      setup.mockInput.pressKey("v", { ctrl: true });
      const frame = await setup.waitForFrame(
        (value) => value.includes("model does not accept images"),
        { maxPasses: 60 },
      );
      expect(frame).toContain("model does not accept images");
      expect(frame).not.toContain("PNG image");
    } finally {
      await setup.dispose();
    }
  });

  test("ends an assistant turn with a model and duration footer", async () => {
    const { fakeController, renderApp } = await import("./app.render");
    const controller = fakeController();
    const setup = await renderApp(controller);
    try {
      await setup.mockInput.typeText("inspect src");
      setup.mockInput.pressEnter();
      await setup.waitFor(() => controller.prompts.length > 0);
      const frame = await setup.waitForFrame((value) => value.includes("▣"), {
        maxPasses: 60,
      });
      expect(frame).toContain("▣ model · ");
      expect(frame).toMatch(/▣ model · \d+(ms|\.\ds)/);
      const footer = frame.split("\n").find((line) => line.includes("▣ model"));
      expect(footer?.indexOf("▣")).toBe(5);
    } finally {
      await setup.dispose();
    }
  });

  test("shows editing while a file-editing tool runs", async () => {
    const { editingController, renderApp } = await import("./app.render");
    const controller = editingController();
    const setup = await renderApp(controller);
    try {
      await setup.mockInput.typeText("edit the file");
      setup.mockInput.pressEnter();
      const frame = await setup.waitForFrame(
        (value) => value.includes("Editing") && value.includes("esc interrupt"),
        { maxPasses: 60 },
      );
      expect(frame).toMatch(/Editing\.{0,3}/);

      controller.release();
      const done = await setup.waitForFrame((value) => value.includes("▣ model · "), {
        maxPasses: 60,
      });
      expect(done).not.toContain("Editing");
    } finally {
      await setup.dispose();
    }
  });

  test("labels an aborted turn footer as interrupted", async () => {
    const { abortableController, renderApp } = await import("./app.render");
    const controller = abortableController();
    const setup = await renderApp(controller);
    try {
      await setup.mockInput.typeText("one");
      setup.mockInput.pressEnter();
      await setup.waitFor(() => controller.prompts.length === 1);
      await setup.waitForFrame((value) => value.includes("First done."), { maxPasses: 60 });

      await setup.mockInput.typeText("two");
      setup.mockInput.pressEnter();
      await setup.waitFor(() => controller.prompts.length === 2);
      setup.mockInput.pressEscape();
      await setup.flush();
      expect(controller.aborts).toBe(0);
      expect(setup.captureCharFrame()).toContain("press esc again to interrupt");
      await new Promise((resolve) => setTimeout(resolve, 20));
      setup.mockInput.pressEscape();
      await new Promise((resolve) => setTimeout(resolve, 100));
      await setup.flush();
      await setup.waitFor(() => controller.aborts === 1);

      const frame = await setup.waitForFrame((value) => value.includes("interrupted"), {
        maxPasses: 60,
      });
      expect(frame).toContain("▣ model · interrupted");
      expect(frame).not.toContain("[aborted]");
    } finally {
      await setup.dispose();
    }
  });

  test("shows a bash description as the title with the command below it", async () => {
    const { bashController, renderConversation } = await import("./app.render");
    const frame = await renderConversation(bashController());

    expect(frame).toContain("# Count markdown files");
    expect(frame).toContain("$ find . -name '*.md' | wc -l");
  });

  test("collapses completed tool calls to their title row", async () => {
    const { mixedToolController, renderConversation } = await import("./app.render");
    const frame = await renderConversation(mixedToolController());

    expect(frame).toContain("# Read src/index.ts");
    expect(frame).not.toContain("1| hello");
  });

  test("expands completed tool output with Ctrl-O", async () => {
    const { mixedToolController, renderApp } = await import("./app.render");
    const controller = mixedToolController();
    const setup = await renderApp(controller);
    try {
      await setup.mockInput.typeText("inspect src");
      setup.mockInput.pressEnter();
      await setup.waitFor(() => controller.prompts.length > 0);
      const collapsed = await setup.waitForFrame((value) => value.includes("Done."), {
        maxPasses: 60,
      });
      expect(collapsed).not.toContain("1| hello");

      setup.mockInput.pressKey("o", { ctrl: true });
      const expanded = await setup.waitForFrame((value) => value.includes("1| hello"), {
        maxPasses: 60,
      });
      expect(expanded).toContain("1| hello");
    } finally {
      await setup.dispose();
    }
  });

  test("keeps failed tool output visible while collapsed", async () => {
    const { mixedToolController, renderConversation } = await import("./app.render");
    const frame = await renderConversation(mixedToolController());

    expect(frame).toContain("✗ false · failed");
    expect(frame).toContain("boom: exit 1");
  });

  test("indents the transcript like opencode", async () => {
    const { fakeController, renderConversation } = await import("./app.render");
    const frame = await renderConversation(fakeController());
    const lines = frame.split("\n");

    const user = lines.find((line) => line.includes("inspect src"));
    const assistant = lines.find((line) => line.includes("Done."));
    const tool = lines.find((line) => line.includes("# Read"));
    expect(user?.indexOf("inspect src")).toBe(5);
    expect(assistant?.indexOf("Done.")).toBe(5);
    expect(tool?.indexOf("# Read")).toBe(5);
  });

  test("draws left-and-right borders on user messages and tool cards", async () => {
    const { fakeController, renderConversation } = await import("./app.render");
    const frame = await renderConversation(fakeController());
    const lines = frame.split("\n");
    const bars = (line: string): number => line.split("┃").length - 1;

    const user = lines.find((line) => line.includes("inspect src"))!;
    const tool = lines.find((line) => line.includes("# Read"))!;

    expect(bars(user)).toBe(2);
    expect(bars(tool)).toBe(2);
    expect(user.trimEnd().endsWith("┃")).toBe(true);
    expect(tool.trimEnd().endsWith("┃")).toBe(true);
  });

  test("gives tool cards the panel background", async () => {
    const { fakeController, renderConversationSpans } = await import("./app.render");
    const { resolveTheme } = await import("../src/theme");
    const { parseColor } = await import("@opentui/core");
    const spans = await renderConversationSpans(fakeController());
    const line = spans.lines.find((item) =>
      item.spans.map((span) => span.text).join("").includes("# Read"),
    );
    const tool = line?.spans.find((span) => span.text.includes("Read"));
    const panel = resolveTheme("dark", {}).panel;
    expect(tool).toBeDefined();
    expect(panel).toBeDefined();
    expect(tool!.bg.equals(parseColor(panel!))).toBe(true);
  });

  test("shows a right sidebar on wide terminals", async () => {
    const { fakeController, renderWide } = await import("./app.render");
    const frame = await renderWide(fakeController());
    expect(frame).toContain("Context");
    expect(frame).not.toContain("Status");
    expect(frame).not.toContain("Keys");
    expect(frame).toContain("Sapiens 0.1.0");
    const context = frame.split("\n").find((line) => line.includes("Context"));
    expect(context?.indexOf("Context")).toBeGreaterThan(96);
    expect(frame).toContain("New session");
    expect(frame).toContain("/tmp/project: main");
  });

  test("shows only the path when the working directory has no branch", async () => {
    const { fakeController, renderWide } = await import("./app.render");
    const { branch: _branch, ...controller } = fakeController();
    const frame = await renderWide(controller);
    expect(frame).toContain("/tmp/project");
    expect(frame).not.toContain(": main");
    expect(frame).not.toContain("/tmp/project:");
  });

  test("keeps the sidebar title pinned above the scrolling sections", async () => {
    const { todosController, renderApp } = await import("./app.render");
    const { ScrollBoxRenderable } = await import("@opentui/core");
    const controller = todosController();
    const setup = await renderApp(controller, {}, { width: 140, height: 14 });
    try {
      await setup.mockInput.typeText("inspect src");
      setup.mockInput.pressEnter();
      await setup.waitFor(() => controller.prompts.length > 0);
      await setup.waitForFrame((value) => value.includes("Done."), { maxPasses: 60 });
      await setup.waitForVisualIdle({ quietFrames: 2, maxFrames: 40 });

      const boxes = descendants(setup.renderer.root).filter(
        (node): node is ScrollBoxRenderable => node instanceof ScrollBoxRenderable,
      );
      const sidebar = boxes.find((box) => renderedText(box).includes("Context"));
      expect(sidebar).toBeDefined();
      // The sections overflow, so scrolling can carry anything inside the box off the top.
      expect(sidebar!.scrollHeight).toBeGreaterThan(sidebar!.height);
      // The title must live outside that box: pinned, not something that scrolls away.
      expect(renderedText(sidebar!)).not.toContain("New session");

      const pinned = setup
        .captureCharFrame()
        .split("\n")
        .findIndex((line) => line.includes("New session"));
      expect(pinned).toBeGreaterThanOrEqual(0);

      sidebar!.scrollTop = sidebar!.scrollHeight;
      await setup.flush();

      const lines = setup.captureCharFrame().split("\n");
      // Scrolled to the end, the top section is gone but the title has not moved.
      expect(lines.some((line) => line.includes("Context"))).toBe(false);
      expect(lines[pinned]).toContain("New session");
    } finally {
      await setup.dispose();
    }
  });

  test("keeps the prompt footer out from under the sidebar", async () => {
    const { abortableController, renderApp } = await import("./app.render");
    const controller = abortableController();
    const setup = await renderApp(controller, {}, { width: 140, height: 30 });
    try {
      await setup.mockInput.typeText("one");
      setup.mockInput.pressEnter();
      await setup.waitFor(() => controller.prompts.length === 1);
      await setup.waitForFrame((value) => value.includes("First done."), { maxPasses: 60 });
      await setup.mockInput.typeText("two");
      setup.mockInput.pressEnter();
      await setup.waitFor(() => controller.prompts.length === 2);
      await setup.flush();

      const lines = setup.captureCharFrame().split("\n");
      const footer = lines.findIndex((line) => line.includes("esc interrupt"));
      expect(footer).toBeGreaterThanOrEqual(0);
      const sidebar = lines.find((line) => line.includes("Context"))!;
      const sidebarCol = sidebar.indexOf("Context") - 2;
      const escCol = lines[footer]!.indexOf("esc interrupt");
      expect(escCol + "esc interrupt".length).toBeLessThanOrEqual(sidebarCol);
    } finally {
      await setup.dispose();
    }
  });

  test("reserves the status row so the prompt does not move when busy", async () => {
    const { abortableController, renderApp } = await import("./app.render");
    const controller = abortableController();
    const setup = await renderApp(controller, {}, { width: 80, height: 24 });
    try {
      await setup.flush();
      const idle = setup.captureCharFrame();

      await setup.mockInput.typeText("one");
      setup.mockInput.pressEnter();
      await setup.waitForFrame((value) => value.includes("First done."), { maxPasses: 60 });

      await setup.mockInput.typeText("two");
      setup.mockInput.pressEnter();
      const busy = await setup.waitForFrame((value) => value.includes("Working"), {
        maxPasses: 60,
      });

      const promptRow = (frame: string): number =>
        frame.split("\n").findIndex((line) => line.includes("model mock"));
      expect(promptRow(idle)).toBeGreaterThanOrEqual(0);
      expect(promptRow(busy)).toBe(promptRow(idle));
    } finally {
      setup.mockInput.pressCtrlC();
      await setup.dispose();
    }
  });

  test("lists modified files in the sidebar", async () => {
    const { renderWideModifiedFiles } = await import("./app.render");
    const frame = await renderWideModifiedFiles();
    const lines = frame.split("\n");
    const sidebar = (needle: string): boolean =>
      lines.some((line) => line.slice(96).includes(needle));
    expect(sidebar("src/index.ts ×2")).toBe(true);
    expect(sidebar("src/new.ts")).toBe(true);
    expect(sidebar("src/broken.ts")).toBe(false);
  });

  test("drops a file created and then deleted in the same session", async () => {
    const { renderWideDeletedFile } = await import("./app.render");
    const frame = await renderWideDeletedFile();
    const lines = frame.split("\n");
    const sidebar = (needle: string): boolean =>
      lines.some((line) => line.slice(96).includes(needle));
    // A pre-existing file changed and then deleted keeps its row: the deletion
    // is itself the change.
    expect(sidebar("src/keep.ts")).toBe(true);
    expect(sidebar("src/scratch.ts")).toBe(false);
  });

  test("drops a file edited back to its original contents", async () => {
    const { renderWideRestoredFile } = await import("./app.render");
    const frame = await renderWideRestoredFile();
    const lines = frame.split("\n");
    const sidebar = (needle: string): boolean =>
      lines.some((line) => line.slice(96).includes(needle));
    expect(sidebar("src/other.ts")).toBe(true);
    expect(sidebar("src/config.ts")).toBe(false);
  });

  test("renders modified file paths muted below the section title", async () => {
    const { renderWideModifiedFilesSpans } = await import("./app.render");
    const { resolveTheme } = await import("../src/theme");
    const { parseColor } = await import("@opentui/core");
    const spans = await renderWideModifiedFilesSpans();
    const theme = resolveTheme("dark", {});
    const SIDEBAR_START = 96;
    const lineOf = (needle: string) => {
      const line = spans.lines.find((item) =>
        item.spans
          .map((span) => span.text)
          .join("")
          .slice(SIDEBAR_START)
          .includes(needle),
      );
      expect(line).toBeDefined();
      return line!;
    };
    const title = lineOf("Modified files").spans.find((span) =>
      span.text.includes("Modified files"),
    );
    const file = lineOf("src/index.ts ×2").spans.find((span) =>
      span.text.includes("src/index.ts"),
    );

    expect(title!.fg.equals(parseColor(theme.fg!))).toBe(true);
    expect(file!.fg.equals(parseColor(theme.muted!))).toBe(true);
    expect(file!.fg.equals(title!.fg)).toBe(false);
  });

  test("lists todos in the sidebar", async () => {
    const { todosController, renderWideTodos } = await import("./app.render");
    const frame = await renderWideTodos(todosController());
    const sidebar = (needle: string): boolean =>
      frame
        .split("\n")
        .some((line) => line.slice(96).includes(needle));
    expect(sidebar("Todo")).toBe(true);
    expect(sidebar("[✓] Write the parser")).toBe(true);
    expect(sidebar("[•] Add sidebar tests")).toBe(true);
    expect(sidebar("[ ] Record it in the changelog")).toBe(true);
  });

  test("hides the todo section once every task is completed", async () => {
    const { todosController, renderWideTodos } = await import("./app.render");
    const frame = await renderWideTodos(todosController("done"));
    const sidebar = (needle: string): boolean =>
      frame
        .split("\n")
        .some((line) => line.slice(96).includes(needle));
    expect(sidebar("Todo")).toBe(false);
    expect(sidebar("Write the parser")).toBe(false);
  });

  test("renders the in-progress todo in the warning color and the rest muted", async () => {
    const { todosController, renderWideTodosSpans } = await import("./app.render");
    const { resolveTheme } = await import("../src/theme");
    const { parseColor } = await import("@opentui/core");
    const spans = await renderWideTodosSpans(todosController());
    const theme = resolveTheme("dark", {});
    const SIDEBAR_START = 96;
    const spanOf = (needle: string) => {
      const line = spans.lines.find((item) =>
        item.spans
          .map((span) => span.text)
          .join("")
          .slice(SIDEBAR_START)
          .includes(needle),
      );
      expect(line).toBeDefined();
      const span = line!.spans.find((item) => item.text.includes(needle));
      expect(span).toBeDefined();
      return span!;
    };

    expect(spanOf("Add sidebar tests").fg.equals(parseColor(theme.warn!))).toBe(true);
    expect(spanOf("Write the parser").fg.equals(parseColor(theme.muted!))).toBe(true);
    expect(spanOf("Record it in the changelog").fg.equals(parseColor(theme.muted!))).toBe(true);
  });

  test("shows a generated conversation title in the sidebar", async () => {
    const { titleController, renderWideConversation } = await import("./app.render");
    const frame = await renderWideConversation(titleController());
    expect(frame).toContain("Inspect source");
  });

  test("copies the transcript selection on mouse up", async () => {
    const { captureClipboard, fakeController } = await import("./app.render");
    const clipboard = captureClipboard();
    const { setup, frame } = await renderDoneConversation(fakeController(), clipboard);
    try {
      await dragNeedle(setup, frame, "Done.");
      expect(clipboard.writes).toEqual(["Done."]);
      expect(setup.captureCharFrame()).toContain("copied 5 chars");
    } finally {
      await setup.dispose();
    }
  });

  test("copies a selection inside the input box", async () => {
    const { captureClipboard, fakeController, renderApp } = await import("./app.render");
    const clipboard = captureClipboard();
    const setup = await renderApp(fakeController(), { clipboard });
    try {
      await setup.mockInput.typeText("hello world");
      await setup.flush();
      const frame = setup.captureCharFrame();
      expect(frame).toContain("hello world");
      await dragNeedle(setup, frame, "hello world", 5);
      expect(clipboard.writes).toEqual(["hello "]);
      expect(setup.captureCharFrame()).toContain("copied 6 chars");
    } finally {
      await setup.dispose();
    }
  });

  test("copies without a local toast when nested (Herdr)", async () => {
    const { captureClipboard, fakeController } = await import("./app.render");
    const clipboard = captureClipboard({ feedback: false });
    const { setup, frame } = await renderDoneConversation(fakeController(), clipboard);
    try {
      await dragNeedle(setup, frame, "Done.");
      expect(clipboard.writes).toEqual(["Done."]);
      const after = setup.captureCharFrame();
      expect(after).not.toContain("copied");
      expect(after).not.toContain("ready");
    } finally {
      await setup.dispose();
    }
  });

  test("reports a failed clipboard write", async () => {
    const { captureClipboard, fakeController } = await import("./app.render");
    const clipboard = captureClipboard({ status: "failed" });
    const { setup, frame } = await renderDoneConversation(fakeController(), clipboard);
    try {
      await dragNeedle(setup, frame, "Done.");
      expect(setup.captureCharFrame()).toContain("clipboard copy failed");
    } finally {
      await setup.dispose();
    }
  });

  test("Esc clears a selection while idle", async () => {
    const { captureClipboard, fakeController } = await import("./app.render");
    const clipboard = captureClipboard();
    const { setup, frame } = await renderDoneConversation(fakeController(), clipboard);
    try {
      await dragNeedle(setup, frame, "Done.");
      expect(setup.renderer.hasSelection).toBe(true);
      setup.mockInput.pressEscape();
      await new Promise((resolve) => setTimeout(resolve, 100));
      await setup.flush();
      expect(setup.renderer.hasSelection).toBe(false);
    } finally {
      await setup.dispose();
    }
  });

  test("Ctrl-C with a selection does not copy while idle", async () => {
    const { captureClipboard, fakeController } = await import("./app.render");
    const clipboard = captureClipboard();
    const { setup, frame } = await renderDoneConversation(fakeController(), clipboard);
    try {
      await dragNeedle(setup, frame, "Done.");
      expect(clipboard.writes).toHaveLength(1);
      setup.mockInput.pressCtrlC();
      await setup.flush();
      expect(clipboard.writes).toHaveLength(1);
      expect(setup.captureCharFrame()).toContain("press Ctrl-D to quit");
    } finally {
      await setup.dispose();
    }
  });

  test("Ctrl-C with a selection aborts a busy turn instead of copying", async () => {
    const { abortableController, captureClipboard, renderApp } = await import("./app.render");
    const clipboard = captureClipboard();
    const controller = abortableController();
    const setup = await renderApp(controller, { clipboard });
    try {
      await setup.mockInput.typeText("one");
      setup.mockInput.pressEnter();
      await setup.waitFor(() => controller.prompts.length === 1);
      const first = await setup.waitForFrame((value) => value.includes("First done."), {
        maxPasses: 60,
      });
      await setup.waitForVisualIdle({ quietFrames: 2, maxFrames: 40 });

      await dragNeedle(setup, first, "First done.");
      expect(clipboard.writes).toHaveLength(1);
      setup.mockInput.pressCtrlC();
      await setup.flush();
      expect(clipboard.writes).toHaveLength(1);
      const idleFrame = setup.captureCharFrame();
      expect(idleFrame).toContain("press Ctrl-D to quit");

      const promptRow = idleFrame
        .split("\n")
        .findIndex((line) => line.includes("Ask anything"));
      await setup.mockMouse.click(6, promptRow);
      await setup.flush();
      await setup.mockInput.typeText("two");
      setup.mockInput.pressEnter();
      await setup.waitFor(() => controller.prompts.length === 2);
      const second = await setup.waitForFrame((value) => value.includes("Second turn."), {
        maxPasses: 60,
      });
      await setup.waitForVisualIdle({ quietFrames: 2, maxFrames: 40 });

      await dragNeedle(setup, second, "Second turn.");
      expect(clipboard.writes).toHaveLength(2);
      setup.mockInput.pressCtrlC();
      await setup.waitFor(() => controller.aborts === 1);
      await setup.flush();
      expect(clipboard.writes).toHaveLength(2);
    } finally {
      await setup.dispose();
    }
  });

  test("/sessions lists saved sessions and reopens the selected one", async () => {
    const { sessionListController, renderApp } = await import("./app.render");
    const controller = sessionListController();
    const setup = await renderApp(controller);
    try {
      await setup.mockInput.typeText("/sessions");
      setup.mockInput.pressEnter();
      const list = await setup.waitForFrame(
        (value) =>
          value.includes("Sessions") &&
          value.includes("First task") &&
          value.includes("Second task") &&
          value.includes("Search from"),
        { maxPasses: 60 },
      );
      expect(list).toContain("↑↓ select");

      setup.mockInput.pressArrow("down");
      setup.mockInput.pressEnter();
      const frame = await setup.waitForFrame(
        (value) =>
          value.includes("Reopened Second task.") && value.includes("saved question session-two"),
        { maxPasses: 60 },
      );

      expect(controller.resumed).toEqual(["session-two"]);
      expect(frame).not.toContain("Search sessions");
      expect(frame).toContain("15 tokens");
    } finally {
      await setup.dispose();
    }
  });

  test("/sessions names an untitled session after its project and time", async () => {
    const { sessionListController, renderApp } = await import("./app.render");
    const controller = sessionListController({ untitled: true });
    const setup = await renderApp(controller);
    try {
      await setup.mockInput.typeText("/sessions");
      setup.mockInput.pressEnter();
      const list = await setup.waitForFrame((value) => value.includes("rewound-project"), {
        maxPasses: 60,
      });

      // opencode labels an untitled session after the root it ran in, so two
      // sessions that never earned a title stay tellable apart.
      expect(list).toContain("rewound-project · ");
      expect(list).not.toContain("Untitled session");
      expect(list).toContain("First task");
    } finally {
      await setup.dispose();
    }
  });

  test("/sessions filters the list as you type", async () => {
    const { sessionListController, renderApp } = await import("./app.render");
    const controller = sessionListController();
    const setup = await renderApp(controller);
    try {
      await setup.mockInput.typeText("/sessions");
      setup.mockInput.pressEnter();
      await setup.waitForFrame((value) => value.includes("First task"), { maxPasses: 60 });

      await setup.mockInput.typeText("Second");
      const filtered = await setup.waitForFrame(
        (value) => value.includes("Second task") && !value.includes("First task"),
        { maxPasses: 60 },
      );
      expect(filtered).toContain("Second");

      setup.mockInput.pressEnter();
      const frame = await setup.waitForFrame((value) => value.includes("Reopened Second task."), {
        maxPasses: 60,
      });
      expect(controller.resumed).toEqual(["session-two"]);
      expect(frame).toContain("saved question session-two");
    } finally {
      await setup.dispose();
    }
  });

  test("/sessions keeps its height while filtering", async () => {
    const { sessionListController, renderApp } = await import("./app.render");
    const controller = sessionListController();
    const setup = await renderApp(controller);
    const panelHeight = (frame: string): number => {
      const lines = frame.split("\n");
      const top = lines.findIndex((line) => line.includes("┌"));
      const bottom = lines.findIndex((line) => line.includes("└"));
      return bottom - top;
    };
    try {
      await setup.mockInput.typeText("/sessions");
      setup.mockInput.pressEnter();
      const initial = await setup.waitForFrame(
        (value) => value.includes("First task") && value.includes("Second task"),
        { maxPasses: 60 },
      );
      const height = panelHeight(initial);

      await setup.mockInput.typeText("Second");
      const filtered = await setup.waitForFrame(
        (value) => value.includes("Second task") && !value.includes("First task"),
        { maxPasses: 60 },
      );
      expect(panelHeight(filtered)).toBe(height);

      await setup.mockInput.typeText("zzz");
      const empty = await setup.waitForFrame((value) => value.includes("No matching sessions"), {
        maxPasses: 60,
      });
      expect(panelHeight(empty)).toBe(height);
    } finally {
      await setup.dispose();
    }
  });

  test("/sessions renames the selected session", async () => {
    const { sessionListController, renderApp } = await import("./app.render");
    const controller = sessionListController();
    const setup = await renderApp(controller);
    try {
      await setup.mockInput.typeText("/sessions");
      setup.mockInput.pressEnter();
      await setup.waitForFrame((value) => value.includes("First task"), { maxPasses: 60 });

      setup.mockInput.pressKey("r", { ctrl: true });
      await setup.waitForFrame((value) => value.includes("rename"), { maxPasses: 60 });
      await setup.mockInput.typeText(" updated");
      setup.mockInput.pressEnter();

      const frame = await setup.waitForFrame((value) => value.includes("First task updated"), {
        maxPasses: 60,
      });
      expect(frame).toContain("Sessions");
      expect(controller.renamed).toEqual([
        { id: "session-one", title: "First task updated" },
      ]);
    } finally {
      await setup.dispose();
    }
  });

  test("/sessions deletes a session after a second ctrl-d", async () => {
    const { sessionListController, renderApp } = await import("./app.render");
    const controller = sessionListController();
    const setup = await renderApp(controller);
    try {
      await setup.mockInput.typeText("/sessions");
      setup.mockInput.pressEnter();
      await setup.waitForFrame((value) => value.includes("First task"), { maxPasses: 60 });

      setup.mockInput.pressKey("d", { ctrl: true });
      await setup.waitForFrame((value) => value.includes("Press ctrl-d again to delete"), {
        maxPasses: 60,
      });
      setup.mockInput.pressEscape();
      await new Promise((resolve) => setTimeout(resolve, 100));
      await setup.waitForFrame((value) => !value.includes("Press ctrl-d again to delete"), {
        maxPasses: 60,
      });
      expect(controller.deleted).toEqual([]);

      setup.mockInput.pressKey("d", { ctrl: true });
      await setup.waitForFrame((value) => value.includes("Press ctrl-d again to delete"), {
        maxPasses: 60,
      });
      setup.mockInput.pressKey("d", { ctrl: true });

      const frame = await setup.waitForFrame((value) => !value.includes("First task"), {
        maxPasses: 60,
      });
      expect(frame).toContain("Second task");
      expect(controller.deleted).toEqual(["session-one"]);
    } finally {
      await setup.dispose();
    }
  });

  test("/sessions accepts a rapid double ctrl-d", async () => {
    const { sessionListController, renderApp } = await import("./app.render");
    const controller = sessionListController();
    const setup = await renderApp(controller);
    try {
      await setup.mockInput.typeText("/sessions");
      setup.mockInput.pressEnter();
      await setup.waitForFrame((value) => value.includes("First task"), { maxPasses: 60 });

      setup.mockInput.pressKey("d", { ctrl: true });
      setup.mockInput.pressKey("d", { ctrl: true });

      await setup.waitForFrame((value) => !value.includes("First task"), { maxPasses: 60 });
      expect(controller.deleted).toEqual(["session-one"]);
    } finally {
      await setup.dispose();
    }
  });

  test("/sessions confirms deletion with enter", async () => {
    const { sessionListController, renderApp } = await import("./app.render");
    const controller = sessionListController();
    const setup = await renderApp(controller);
    try {
      await setup.mockInput.typeText("/sessions");
      setup.mockInput.pressEnter();
      await setup.waitForFrame((value) => value.includes("First task"), { maxPasses: 60 });

      setup.mockInput.pressKey("d", { ctrl: true });
      await setup.waitForFrame((value) => value.includes("Press ctrl-d again to delete"), {
        maxPasses: 60,
      });
      setup.mockInput.pressEnter();

      await setup.waitForFrame((value) => !value.includes("First task"), { maxPasses: 60 });
      expect(controller.deleted).toEqual(["session-one"]);
      expect(controller.resumed).toEqual([]);
    } finally {
      await setup.dispose();
    }
  });

  test("/sessions arms deletion with ctrl-x as a ctrl-d fallback", async () => {
    const { sessionListController, renderApp } = await import("./app.render");
    const controller = sessionListController();
    const setup = await renderApp(controller);
    try {
      await setup.mockInput.typeText("/sessions");
      setup.mockInput.pressEnter();
      await setup.waitForFrame((value) => value.includes("First task"), { maxPasses: 60 });

      setup.mockInput.pressKey("x", { ctrl: true });
      await setup.waitForFrame((value) => value.includes("Press ctrl-d again to delete"), {
        maxPasses: 60,
      });
      setup.mockInput.pressKey("x", { ctrl: true });

      await setup.waitForFrame((value) => !value.includes("First task"), { maxPasses: 60 });
      expect(controller.deleted).toEqual(["session-one"]);
    } finally {
      await setup.dispose();
    }
  });

  test("/sessions deleting the active session starts a fresh one", async () => {
    const { sessionListController, renderApp } = await import("./app.render");
    const controller = sessionListController({ currentId: "session-one" });
    let quits = 0;
    const setup = await renderApp(controller, { onQuit: () => (quits += 1) });
    try {
      await setup.mockInput.typeText("/sessions");
      setup.mockInput.pressEnter();
      await setup.waitForFrame((value) => value.includes("First task"), { maxPasses: 60 });

      setup.mockInput.pressKey("d", { ctrl: true });
      await setup.waitForFrame((value) => value.includes("Press ctrl-d again to delete"), {
        maxPasses: 60,
      });
      setup.mockInput.pressKey("d", { ctrl: true });

      const frame = await setup.waitForFrame(
        (value) => !value.includes("Sessions") && !value.includes("First task"),
        { maxPasses: 60 },
      );
      expect(frame).toContain("Sapiens");
      expect(controller.deleted).toEqual(["session-one"]);
      expect(quits).toBe(0);
    } finally {
      await setup.dispose();
    }
  });

  test("/sessions is dismissed with escape", async () => {
    const { sessionListController, renderApp } = await import("./app.render");
    const controller = sessionListController();
    const setup = await renderApp(controller);
    try {
      await setup.mockInput.typeText("/sessions");
      setup.mockInput.pressEnter();
      await setup.waitForFrame((value) => value.includes("First task"), { maxPasses: 60 });

      setup.mockInput.pressEscape();
      await new Promise((resolve) => setTimeout(resolve, 100));
      const frame = await setup.waitForFrame((value) => !value.includes("First task"), {
        maxPasses: 60,
      });
      expect(frame).not.toContain("Search sessions");
      expect(controller.resumed).toEqual([]);
      expect(setup.renderer.currentFocusedRenderable?.constructor.name).toBe(
        "TextareaRenderable",
      );
    } finally {
      await setup.dispose();
    }
  });

  test("/sessions is ignored while a turn is running", async () => {
    const { abortableController, renderApp } = await import("./app.render");
    const controller = abortableController();
    const setup = await renderApp(controller);
    try {
      await setup.mockInput.typeText("one");
      setup.mockInput.pressEnter();
      await setup.waitForFrame((value) => value.includes("First done."), { maxPasses: 60 });

      await setup.mockInput.typeText("two");
      setup.mockInput.pressEnter();
      await setup.waitFor(() => controller.turns === 2);

      await setup.mockInput.typeText("/sessions");
      setup.mockInput.pressEnter();
      const frame = await setup.waitForFrame((value) => value.includes("/sessions ignored"), {
        maxPasses: 60,
      });
      expect(frame).toContain("First done.");
      expect(frame).not.toContain("Search sessions");
    } finally {
      setup.mockInput.pressEscape();
      await setup.dispose();
    }
  });

  test("/new starts a fresh session without quitting", async () => {
    const { newSessionController, renderApp } = await import("./app.render");
    const controller = newSessionController();
    const setup = await renderApp(controller);
    try {
      await setup.mockInput.typeText("inspect src");
      setup.mockInput.pressEnter();
      await setup.waitForFrame(
        (value) => value.includes("Done.") && value.includes("15 tokens"),
        { maxPasses: 60 },
      );
      expect(controller.resets).toBe(0);

      await setup.mockInput.typeText("/new");
      setup.mockInput.pressEnter();
      const frame = await setup.waitForFrame(
        (value) => !value.includes("Done.") && value.includes("0 tokens"),
        { maxPasses: 60 },
      );

      expect(frame).toContain("Sapiens 0.1.0");
      expect(frame).not.toContain("inspect src");
      expect(controller.resets).toBe(1);
      // The prompt stays focused so the next question can be typed right away.
      expect(setup.renderer.currentFocusedRenderable?.constructor.name).toBe(
        "TextareaRenderable",
      );
    } finally {
      await setup.dispose();
    }
  });

  test("/fork opens a turn picker and rewinds the transcript to the chosen turn", async () => {
    const { forkingController, renderApp } = await import("./app.render");
    const controller = forkingController();
    const setup = await renderApp(controller);
    try {
      await setup.mockInput.typeText("inspect src");
      setup.mockInput.pressEnter();
      await setup.waitForFrame((value) => value.includes("Done."), { maxPasses: 60 });
      expect(controller.forks).toEqual([]);

      await setup.mockInput.typeText("/fork");
      setup.mockInput.pressEnter();
      const picker = await setup.waitForFrame((value) => value.includes("Fork at a turn"), {
        maxPasses: 60,
      });
      expect(picker).toContain("first question");
      expect(picker).toContain("second question");
      // Forking has not happened yet: /fork only opens the picker.
      expect(controller.forks).toEqual([]);

      // The first turn is highlighted, so Enter forks there.
      setup.mockInput.pressEnter();
      const frame = await setup.waitForFrame(
        (value) => value.includes("forked at turn 1 into session forked01"),
        { maxPasses: 60 },
      );

      expect(controller.forks).toEqual([2]);
      // The transcript is rebuilt from the retained history, so the dropped
      // tail leaves the screen instead of staying behind.
      expect(frame).toContain("first question");
      expect(frame).toContain("First answer.");
      expect(frame).not.toContain("second question");
      expect(frame).not.toContain("inspect src");
      expect(setup.renderer.currentFocusedEditor?.plainText).toBe("");
    } finally {
      await setup.dispose();
    }
  });

  test("escape closes the fork picker without forking", async () => {
    const { forkingController, renderApp } = await import("./app.render");
    const controller = forkingController();
    const setup = await renderApp(controller);
    try {
      await setup.mockInput.typeText("inspect src");
      setup.mockInput.pressEnter();
      await setup.waitForFrame((value) => value.includes("Done."), { maxPasses: 60 });

      await setup.mockInput.typeText("/fork");
      setup.mockInput.pressEnter();
      await setup.waitForFrame((value) => value.includes("Fork at a turn"), { maxPasses: 60 });

      setup.mockInput.pressEscape();
      await new Promise((resolve) => setTimeout(resolve, 100));
      const frame = await setup.waitForFrame((value) => !value.includes("Fork at a turn"), {
        maxPasses: 60,
      });

      expect(controller.forks).toEqual([]);
      // The conversation is untouched and the composer is usable again.
      expect(frame).toContain("inspect src");
      expect(frame).toContain("Done.");
      expect(setup.renderer.currentFocusedRenderable?.constructor.name).toBe(
        "TextareaRenderable",
      );
    } finally {
      await setup.dispose();
    }
  });

  test("up and down arrows browse prompt history from the composer edges", async () => {
    const { fakeController, renderApp } = await import("./app.render");
    const { createPromptHistory } = await import("../src/history");
    const setup = await renderApp(fakeController(), {
      history: createPromptHistory({
        persist: false,
        entries: ["first prompt", "second prompt"],
      }),
    });
    try {
      await setup.flush();

      setup.mockInput.pressArrow("up");
      await setup.flush();
      expect(setup.captureCharFrame()).toContain("second prompt");

      setup.mockInput.pressArrow("up");
      await setup.flush();
      expect(setup.captureCharFrame()).toContain("first prompt");

      // Recall puts the caret at the start, so Down first walks to the end of
      // the composer before it browses forward (matching OpenCode).
      setup.mockInput.pressKey("END");
      setup.mockInput.pressArrow("down");
      await setup.flush();
      expect(setup.captureCharFrame()).toContain("second prompt");

      setup.mockInput.pressArrow("down");
      await setup.flush();
      const restored = setup.captureCharFrame();
      expect(restored).not.toContain("first prompt");
      expect(restored).not.toContain("second prompt");

      await setup.mockInput.typeText("my draft");
      setup.mockInput.pressKey("HOME");
      setup.mockInput.pressArrow("up");
      await setup.flush();
      expect(setup.captureCharFrame()).toContain("second prompt");

      setup.mockInput.pressKey("END");
      setup.mockInput.pressArrow("down");
      await setup.flush();
      expect(setup.captureCharFrame()).toContain("my draft");
    } finally {
      await setup.dispose();
    }
  });

  test("submitted prompts are recorded and recalled with up", async () => {
    const { fakeController, renderApp } = await import("./app.render");
    const { createPromptHistory } = await import("../src/history");
    const history = createPromptHistory({ persist: false });
    const setup = await renderApp(fakeController(), { history });
    try {
      await setup.mockInput.typeText("earlier question");
      setup.mockInput.pressEnter();
      await setup.waitForFrame((value) => value.includes("Done."), { maxPasses: 60 });
      await setup.waitForVisualIdle({ quietFrames: 2, maxFrames: 40 });

      expect(history.entries).toEqual(["earlier question"]);
      const editor = setup.renderer.currentFocusedEditor;
      expect(editor?.plainText).toBe("");

      setup.mockInput.pressArrow("up");
      await setup.flush();
      expect(editor?.plainText).toBe("earlier question");
    } finally {
      await setup.dispose();
    }
  });

  test("suggests slash commands and completes the highlighted one", async () => {
    const { fakeController, renderApp } = await import("./app.render");
    const setup = await renderApp(fakeController());
    try {
      await setup.mockInput.typeText("/ses");
      const frame = await setup.waitForFrame(
        (value) =>
          value.includes("/sessions") && value.includes("Switch to a saved session"),
        { maxPasses: 60 },
      );
      expect(frame).not.toContain("tab complete");
      expect(frame).not.toContain("enter run");

      setup.mockInput.pressTab();
      await setup.flush();
      expect(setup.renderer.currentFocusedEditor?.plainText).toBe("/sessions");

      setup.mockInput.pressEnter();
      const after = await setup.waitForFrame(
        (value) => value.includes("no saved sessions yet"),
        { maxPasses: 60 },
      );
      expect(after).not.toContain("Switch to a saved session");
    } finally {
      await setup.dispose();
    }
  });

  test("enter runs the highlighted suggestion for a partial command", async () => {
    const { newSessionController, renderApp } = await import("./app.render");
    const controller = newSessionController();
    const setup = await renderApp(controller);
    try {
      await setup.mockInput.typeText("/ne");
      setup.mockInput.pressEnter();
      await setup.flush();
      expect(controller.resets).toBe(1);
      expect(setup.captureCharFrame()).not.toContain("Unknown command");
    } finally {
      await setup.dispose();
    }
  });

  test("arrow keys move the slash-command selection", async () => {
    const { newSessionController, renderApp } = await import("./app.render");
    const controller = newSessionController();
    const setup = await renderApp(controller);
    try {
      await setup.mockInput.typeText("/");
      await setup.waitForFrame((value) => value.includes("Show commands and key bindings"), {
        maxPasses: 60,
      });
      setup.mockInput.pressArrow("down");
      setup.mockInput.pressEnter();
      await setup.flush();
      expect(controller.resets).toBe(1);
    } finally {
      await setup.dispose();
    }
  });

  test("escape dismisses slash-command suggestions", async () => {
    const { fakeController, renderApp } = await import("./app.render");
    const setup = await renderApp(fakeController());
    try {
      await setup.mockInput.typeText("/ses");
      await setup.waitForFrame((value) => value.includes("Switch to a saved session"), {
        maxPasses: 60,
      });
      setup.mockInput.pressEscape();
      await new Promise((resolve) => setTimeout(resolve, 100));
      await setup.flush();
      const frame = setup.captureCharFrame();
      expect(frame).not.toContain("Switch to a saved session");
      expect(setup.renderer.currentFocusedEditor?.plainText).toBe("/ses");
    } finally {
      await setup.dispose();
    }
  });

  test("/new is ignored while a turn is running", async () => {
    const { abortableController, renderApp } = await import("./app.render");
    const controller = abortableController();
    const setup = await renderApp(controller);
    try {
      await setup.mockInput.typeText("one");
      setup.mockInput.pressEnter();
      await setup.waitForFrame((value) => value.includes("First done."), {
        maxPasses: 60,
      });

      await setup.mockInput.typeText("two");
      setup.mockInput.pressEnter();
      await setup.waitFor(() => controller.turns === 2);

      await setup.mockInput.typeText("/new");
      setup.mockInput.pressEnter();
      const frame = await setup.waitForFrame((value) => value.includes("/new ignored"), {
        maxPasses: 60,
      });

      expect(controller.resets).toBe(0);
      expect(frame).toContain("First done.");
    } finally {
      setup.mockInput.pressEscape();
      await setup.dispose();
    }
  });

  test("/fork is ignored while a turn is running", async () => {
    const { abortableController, renderApp } = await import("./app.render");
    const controller = abortableController();
    const setup = await renderApp(controller);
    try {
      await setup.mockInput.typeText("one");
      setup.mockInput.pressEnter();
      await setup.waitForFrame((value) => value.includes("First done."), {
        maxPasses: 60,
      });

      await setup.mockInput.typeText("two");
      setup.mockInput.pressEnter();
      await setup.waitFor(() => controller.turns === 2);

      await setup.mockInput.typeText("/fork");
      setup.mockInput.pressEnter();
      const frame = await setup.waitForFrame((value) => value.includes("/fork ignored"), {
        maxPasses: 60,
      });

      expect(controller.forks).toBe(0);
      expect(frame).toContain("First done.");
    } finally {
      setup.mockInput.pressEscape();
      await setup.dispose();
    }
  });
});
