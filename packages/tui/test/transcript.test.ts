import { describe, expect, test } from "bun:test";
import {
  appendError,
  appendNotice,
  appendUser,
  applyTranscriptEvent,
  emptyTranscript,
  finalizeAssistant,
  hasAssistantText,
  toggleAllTools,
  type TranscriptEntry,
  type TranscriptState,
} from "../src/transcript";

function tools(state: TranscriptState): Extract<TranscriptEntry, { kind: "tool" }>[] {
  return state.entries.filter(
    (entry): entry is Extract<TranscriptEntry, { kind: "tool" }> => entry.kind === "tool",
  );
}

describe("transcript", () => {
  test("records user and notice entries", () => {
    let state = emptyTranscript();
    state = appendUser(state, "hello");
    state = appendNotice(state, "notice");
    state = appendError(state, "boom");
    expect(state.entries.map((entry) => entry.kind)).toEqual(["user", "notice", "error"]);
  });

  test("streams text into a single assistant entry per step", () => {
    let state = appendUser(emptyTranscript(), "hi");
    state = applyTranscriptEvent(state, { type: "step.start", step: 1 });
    state = applyTranscriptEvent(state, { type: "text.delta", text: "Hel" });
    state = applyTranscriptEvent(state, { type: "text.delta", text: "lo" });
    const assistants = state.entries.filter((entry) => entry.kind === "assistant");
    expect(assistants).toHaveLength(1);
    expect(assistants[0]).toMatchObject({ kind: "assistant", text: "Hello" });
    expect(hasAssistantText(state)).toBe(true);

    state = applyTranscriptEvent(state, { type: "step.start", step: 2 });
    state = applyTranscriptEvent(state, { type: "text.delta", text: "Again" });
    expect(state.entries.filter((entry) => entry.kind === "assistant")).toHaveLength(2);
  });

  test("tracks reasoning separately", () => {
    let state = emptyTranscript();
    state = applyTranscriptEvent(state, { type: "reasoning.delta", text: "thinking" });
    state = applyTranscriptEvent(state, { type: "reasoning.delta", text: " more" });
    expect(state.entries).toHaveLength(1);
    expect(state.entries[0]).toMatchObject({ kind: "reasoning", text: "thinking more" });
  });

  test("creates and completes tool cards", () => {
    let state = emptyTranscript();
    state = applyTranscriptEvent(state, {
      type: "tool.start",
      id: "call-1",
      name: "read",
      input: { path: "src/index.ts" },
    });
    let cards = tools(state);
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({
      name: "read",
      summary: "src/index.ts",
      status: "running",
      expanded: false,
    });

    state = applyTranscriptEvent(state, {
      type: "tool.end",
      id: "call-1",
      name: "read",
      output: "1| hello",
      durationMs: 12,
      isError: false,
    });
    cards = tools(state);
    expect(cards[0]).toMatchObject({ status: "ok", durationMs: 12, output: "1| hello" });
  });

  test("keeps tool output for an unmatched completion", () => {
    const state = applyTranscriptEvent(emptyTranscript(), {
      type: "tool.end",
      id: "missing",
      name: "grep",
      output: "nope",
      durationMs: 5,
      isError: true,
    });
    expect(tools(state)[0]).toMatchObject({ status: "error", isError: true, output: "nope" });
  });

  test("expands and collapses all tool cards", () => {
    let state = applyTranscriptEvent(emptyTranscript(), {
      type: "tool.start",
      id: "call-1",
      name: "glob",
      input: { pattern: "*.ts" },
    });
    state = applyTranscriptEvent(state, {
      type: "tool.start",
      id: "call-2",
      name: "read",
      input: { path: "a.ts" },
    });
    state = toggleAllTools(state);
    expect(tools(state).every((card) => card.expanded)).toBe(true);
    state = toggleAllTools(state);
    expect(tools(state).every((card) => !card.expanded)).toBe(true);
  });

  test("finalizes the last assistant text", () => {
    let state = applyTranscriptEvent(emptyTranscript(), { type: "text.delta", text: "partial" });
    state = finalizeAssistant(state, "final answer");
    expect(state.entries[0]).toMatchObject({ kind: "assistant", text: "final answer" });

    const withTool = applyTranscriptEvent(emptyTranscript(), {
      type: "tool.start",
      id: "call-1",
      name: "read",
      input: {},
    });
    const appended = finalizeAssistant(withTool, "after tool");
    expect(appended.entries.at(-1)).toMatchObject({ kind: "assistant", text: "after tool" });
  });

  test("does not duplicate text already rendered before a tool call", () => {
    let state = emptyTranscript();
    state = applyTranscriptEvent(state, { type: "text.delta", text: "same" });
    state = applyTranscriptEvent(state, {
      type: "tool.start",
      id: "call-1",
      name: "read",
      input: {},
    });
    const result = finalizeAssistant(state, "same");
    expect(result).toBe(state);
  });
});
