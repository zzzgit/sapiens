import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  MAX_PROMPT_HISTORY,
  createPromptHistory,
  parsePromptHistory,
  resolvePromptHistoryPath,
} from "../src/history";

describe("parsePromptHistory", () => {
  test("reads JSONL entries and skips malformed lines", () => {
    const text = [
      JSON.stringify({ text: "first" }),
      "",
      "not json",
      JSON.stringify({ text: 42 }),
      JSON.stringify({ text: "second" }),
    ].join("\n");
    expect(parsePromptHistory(text)).toEqual(["first", "second"]);
  });

  test("keeps only the most recent entries", () => {
    const text = Array.from({ length: MAX_PROMPT_HISTORY + 5 }, (_, index) =>
      JSON.stringify({ text: `prompt-${index}` }),
    ).join("\n");
    const entries = parsePromptHistory(text);
    expect(entries).toHaveLength(MAX_PROMPT_HISTORY);
    expect(entries[0]).toBe("prompt-5");
    expect(entries.at(-1)).toBe(`prompt-${MAX_PROMPT_HISTORY + 4}`);
  });

  test("drops saved slash commands", () => {
    const text = [
      JSON.stringify({ text: "/sessions" }),
      JSON.stringify({ text: "first" }),
      JSON.stringify({ text: "/help" }),
    ].join("\n");
    expect(parsePromptHistory(text)).toEqual(["first"]);
  });
});

describe("createPromptHistory", () => {
  test("walks backwards and restores the draft on the way forward", () => {
    const history = createPromptHistory({ persist: false, entries: ["one", "two"] });

    expect(history.previous("draft")).toBe("two");
    expect(history.previous("two")).toBe("one");
    expect(history.previous("one")).toBeUndefined();
    expect(history.next("one")).toBe("two");
    expect(history.next("two")).toBe("draft");
    expect(history.next("draft")).toBeUndefined();
  });

  test("stops browsing after the recalled prompt is edited", () => {
    const history = createPromptHistory({ persist: false, entries: ["one", "two"] });

    expect(history.previous("draft")).toBe("two");
    expect(history.previous("edited")).toBeUndefined();
  });

  test("appends submissions, skipping consecutive duplicates", () => {
    const history = createPromptHistory({ persist: false });

    history.append("one");
    history.append("two");
    history.append("two");
    expect(history.entries).toEqual(["one", "two"]);
    expect(history.previous("")).toBe("two");
    history.append("one");
    expect(history.previous("")).toBe("one");
  });

  test("does not record slash commands", () => {
    const history = createPromptHistory({ persist: false, entries: ["/old", "one"] });

    expect(history.entries).toEqual(["one"]);
    history.append("/help");
    history.append("two");
    expect(history.entries).toEqual(["one", "two"]);
  });

  test("resets navigation after a submission", () => {
    const history = createPromptHistory({ persist: false, entries: ["one"] });

    expect(history.previous("draft")).toBe("one");
    history.append("two");
    expect(history.previous("")).toBe("two");
  });

  test("caps the in-memory list", () => {
    const history = createPromptHistory({ persist: false });
    for (let index = 0; index < MAX_PROMPT_HISTORY + 3; index += 1) {
      history.append(`prompt-${index}`);
    }
    expect(history.entries).toHaveLength(MAX_PROMPT_HISTORY);
    expect(history.entries[0]).toBe("prompt-3");
  });

  test("persists entries across instances and honors the path override", () => {
    const directory = mkdtempSync(join(tmpdir(), "sapiens-history-"));
    const path = join(directory, "prompt-history.jsonl");
    try {
      const history = createPromptHistory({ persist: true, env: { SAPIENS_PROMPT_HISTORY: path } });
      history.append("first");
      history.append("line one\nline two");

      const reloaded = createPromptHistory({ persist: true, env: { SAPIENS_PROMPT_HISTORY: path } });
      expect(reloaded.entries).toEqual(["first", "line one\nline two"]);
      expect(readFileSync(path, "utf8").trim().split("\n")).toHaveLength(2);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test("uses XDG_DATA_HOME when no override is set", () => {
    const path = resolvePromptHistoryPath({
      env: { XDG_DATA_HOME: "/tmp/data" },
      homeDir: "/home/person",
    });
    expect(path).toBe("/tmp/data/sapiens/prompt-history.jsonl");
  });
});
