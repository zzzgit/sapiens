import { describe, expect, test } from "bun:test";
import { applyTranscriptEvent, emptyTranscript } from "../src/transcript";
import { collectTodos, parseTodoInput, todoMarker } from "../src/todos";

describe("todos", () => {
  test("parses a todo payload and defaults a missing status to pending", () => {
    expect(
      parseTodoInput({
        todos: [
          { content: "one", status: "completed" },
          { content: "two" },
          { content: "three", status: "in_progress" },
        ],
      }),
    ).toEqual([
      { content: "one", status: "completed" },
      { content: "two", status: "pending" },
      { content: "three", status: "in_progress" },
    ]);
  });

  test("ignores malformed input instead of blanking the list", () => {
    expect(parseTodoInput(undefined)).toBeUndefined();
    expect(parseTodoInput("todos")).toBeUndefined();
    expect(parseTodoInput({})).toBeUndefined();
    expect(parseTodoInput({ todos: [{ content: "", status: "pending" }] })).toEqual([]);
  });

  test("renders opencode-style markers", () => {
    expect(todoMarker("pending")).toBe("[ ]");
    expect(todoMarker("in_progress")).toBe("[•]");
    expect(todoMarker("completed")).toBe("[✓]");
  });

  test("keeps the latest successful todo call on the transcript", () => {
    let state = emptyTranscript();
    state = applyTranscriptEvent(state, {
      type: "tool.start",
      id: "call-1",
      name: "todo",
      input: { todos: [{ content: "first", status: "pending" }] },
    });
    expect(collectTodos(state.entries)).toEqual([]);
    state = applyTranscriptEvent(state, {
      type: "tool.end",
      id: "call-1",
      name: "todo",
      output: "1 pending",
      durationMs: 1,
      isError: false,
    });
    expect(collectTodos(state.entries)).toEqual([{ content: "first", status: "pending" }]);

    state = applyTranscriptEvent(state, {
      type: "tool.start",
      id: "call-2",
      name: "todo",
      input: { todos: [{ content: "second", status: "in_progress" }] },
    });
    state = applyTranscriptEvent(state, {
      type: "tool.end",
      id: "call-2",
      name: "todo",
      output: "1 in progress",
      durationMs: 1,
      isError: false,
    });
    expect(collectTodos(state.entries)).toEqual([{ content: "second", status: "in_progress" }]);
  });

  test("ignores failed and unrelated tool calls", () => {
    let state = emptyTranscript();
    state = applyTranscriptEvent(state, {
      type: "tool.start",
      id: "call-1",
      name: "todo",
      input: { todos: [{ content: "keep", status: "pending" }] },
    });
    state = applyTranscriptEvent(state, {
      type: "tool.start",
      id: "call-2",
      name: "read",
      input: { path: "src/index.ts" },
    });
    state = applyTranscriptEvent(state, {
      type: "tool.end",
      id: "call-2",
      name: "read",
      output: "1| hello",
      durationMs: 2,
      isError: false,
    });
    expect(collectTodos(state.entries)).toEqual([]);
  });
});
