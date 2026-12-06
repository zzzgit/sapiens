import { describe, expect, test } from "bun:test";
import { ensureSolidTransformPlugin } from "@opentui/solid/bun-plugin";

ensureSolidTransformPlugin();

describe("App", () => {
  test("renders the status, transcript, and input hints", async () => {
    const { fakeController, renderShell } = await import("./app.render");
    const frame = await renderShell(fakeController());
    expect(frame).toContain("Sapiens 0.1.0");
    expect(frame).toContain("mock/model");
    expect(frame).toContain("abc12345");
    expect(frame).toContain("Enter send");
  });

  test("shows an inline permission modal and approves with y", async () => {
    const { approvalController, renderApproval } = await import("./app.render");
    const controller = approvalController();
    const frames = await renderApproval(controller);

    expect(frames.modal).toContain("permission required");
    expect(frames.modal).toContain("bash");
    expect(frames.modal).toContain("rm -rf build");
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

});
