import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createModifiedFileTracker } from "../src/modified-files";
import type { TranscriptEntry } from "../src/transcript";

type ToolEntry = Extract<TranscriptEntry, { kind: "tool" }>;

function toolEntry(summary: string, name = "edit"): ToolEntry {
  return {
    kind: "tool",
    id: summary,
    callId: summary,
    name,
    summary,
    title: summary,
    status: "ok",
    isError: false,
    expanded: false,
  };
}

describe("modified file tracker", () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "sapiens-files-"));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  function write(path: string, content: string): void {
    const target = join(root, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }

  /** Captures the baseline, applies the mutation, then collects. */
  function run(
    path: string,
    content: string | undefined,
  ): readonly { path: string; changes: number }[] {
    const tracker = createModifiedFileTracker();
    tracker.capture(root, path);
    if (content === undefined) {
      rmSync(join(root, path), { force: true });
    } else {
      write(path, content);
    }
    tracker.invalidate();
    return tracker.collect([toolEntry(path)], root);
  }

  test("lists a changed pre-existing file", () => {
    write("config.ts", "x");
    expect(run("config.ts", "y")).toEqual([{ path: "config.ts", changes: 1 }]);
  });

  test("drops a pre-existing file edited back to its original contents", () => {
    write("config.ts", "x");
    expect(run("config.ts", "x")).toEqual([]);
  });

  test("drops a file created and then deleted", () => {
    expect(run("scratch.ts", undefined)).toEqual([]);
  });

  test("lists a pre-existing file that was changed and then deleted", () => {
    write("config.ts", "x");
    expect(run("config.ts", undefined)).toEqual([{ path: "config.ts", changes: 1 }]);
  });

  test("lists a file created this session", () => {
    expect(run("new.ts", "x")).toEqual([{ path: "new.ts", changes: 1 }]);
  });

  test("counts repeated successful edits of one file", () => {
    write("config.ts", "x");
    const tracker = createModifiedFileTracker();
    tracker.capture(root, "config.ts");
    write("config.ts", "y");
    tracker.invalidate();
    write("config.ts", "z");
    tracker.invalidate();
    expect(tracker.collect([toolEntry("config.ts"), toolEntry("config.ts")], root)).toEqual([
      { path: "config.ts", changes: 2 },
    ]);
  });

  test("ignores failed calls and non-mutating tools", () => {
    const tracker = createModifiedFileTracker();
    const failed: ToolEntry = { ...toolEntry("broken.ts"), status: "error" };
    const read: ToolEntry = toolEntry("src/index.ts", "read");
    expect(tracker.collect([failed, read], root)).toEqual([]);
  });

  test("keeps the first capture so a restore is measured against the session start", () => {
    write("config.ts", "x");
    const tracker = createModifiedFileTracker();
    tracker.capture(root, "config.ts");
    write("config.ts", "y");
    tracker.capture(root, "config.ts");
    tracker.invalidate();
    expect(tracker.collect([toolEntry("config.ts")], root)).toEqual([
      { path: "config.ts", changes: 1 },
    ]);
  });

  test("resolves relative, absolute, and home paths the way the tools do", () => {
    write("src/index.ts", "x");
    const tracker = createModifiedFileTracker();
    tracker.capture(root, "src/index.ts");
    write("src/index.ts", "y");
    tracker.invalidate();
    // Same file reached through its absolute path.
    expect(tracker.collect([toolEntry(join(root, "src/index.ts"))], root)).toEqual([
      { path: "src/index.ts", changes: 1 },
    ]);
  });

  test("drops a file with no baseline once it is gone", () => {
    // Rows rebuilt from a resumed session's history have no baseline: a file
    // that no longer exists cannot be proven to be a deletion.
    write("config.ts", "x");
    const tracker = createModifiedFileTracker();
    const entries = [toolEntry("config.ts")];
    expect(tracker.collect(entries, root)).toEqual([{ path: "config.ts", changes: 1 }]);
    rmSync(join(root, "config.ts"));
    tracker.invalidate();
    expect(tracker.collect(entries, root)).toEqual([]);
  });
});
