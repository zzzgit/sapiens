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

  test("sends a prompt and renders streamed text and tool cards", async () => {
    const { fakeController, renderConversation } = await import("./app.render");
    const controller = fakeController();
    const frame = await renderConversation(controller);

    expect(controller.prompts).toEqual(["inspect src"]);
    expect(frame).toContain("you");
    expect(frame).toContain("inspect src");
    expect(frame).toContain("I'll read it.");
    expect(frame).toContain("read");
    expect(frame).toContain("src/index.ts");
    expect(frame).toContain("Done.");
    expect(frame).toContain("15 tok");
  });
});
