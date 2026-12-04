import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, statSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  FileSessionStore,
  deleteSession,
  latestSessionId,
  listSessionIds,
  listSessions,
  readSessionApprovals,
  readSessionMessages,
  readSessionRecords,
  readSessionTitle,
  readSessionUsage,
  renameSession,
  sessionFilePath,
} from "../src/index";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "sapiens-session-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function location(dir: string): { env: Record<string, string | undefined>; homeDir: string } {
  return { env: { SAPIENS_SESSIONS_DIR: join(dir, "sessions") }, homeDir: dir };
}

function usage(input = 1, output = 2) {
  return {
    inputTokens: input,
    outputTokens: output,
    totalTokens: input + output,
    cachedInputTokens: 0,
    reasoningTokens: 0,
  };
}

describe("FileSessionStore", () => {
  test("writes headers, messages, permissions, and turns as JSONL", () => {
    const dir = makeTempDir();
    const options = location(dir);
    const store = new FileSessionStore({
      ...options,
      id: "session1",
      cwd: "/work",
      model: "mock/model",
      provider: "mock",
    });

    store.appendMessage({ role: "user", content: "hello" });
    store.appendAudit({
      at: "now",
      tool: "bash",
      action: "shell",
      resources: ["ls"],
      decision: "allow",
      approvedBy: "rule",
      reason: "rule",
    });
    store.appendTurn({ stopReason: "model", steps: 1, usage: usage() });

    expect(store.id).toBe("session1");
    const records = readSessionRecords("session1", options);
    expect(records.map((record) => record.type)).toEqual([
      "session",
      "message",
      "permission",
      "turn",
    ]);
    expect(readSessionMessages("session1", options)).toEqual([
      { role: "user", content: "hello" },
    ]);
  });

  test("persists and deduplicates approvals", () => {
    const options = location(makeTempDir());
    const store = new FileSessionStore({
      ...options,
      id: "approved",
      cwd: "/work",
      model: "m",
      provider: "mock",
    });

    const rule = { action: "edit", resource: "/tmp/project/*", effect: "allow" as const };
    store.appendApproval(rule);
    store.appendApproval(rule);
    store.appendApproval({ action: "webfetch", resource: "https://example.com/*", effect: "allow" });

    expect(readSessionApprovals("approved", options)).toEqual([
      rule,
      { action: "webfetch", resource: "https://example.com/*", effect: "allow" },
    ]);
  });

  test("persists and replaces the generated session title", () => {
    const options = location(makeTempDir());
    const store = new FileSessionStore({
      ...options,
      id: "titled",
      cwd: "/work",
      model: "m",
      provider: "mock",
    });

    expect(readSessionTitle("titled", options)).toBeUndefined();
    store.setTitle("Investigate login bug");
    expect(readSessionTitle("titled", options)).toBe("Investigate login bug");
    store.setTitle("Login bug follow-up");
    expect(readSessionTitle("titled", options)).toBe("Login bug follow-up");
  });

  test("renames and deletes saved sessions", () => {
    const options = location(makeTempDir());
    const store = new FileSessionStore({
      ...options,
      id: "editable",
      cwd: "/work",
      model: "m",
      provider: "mock",
    });
    store.appendMessage({ role: "user", content: "hello" });
    utimesSync(store.filePath, new Date(1_000), new Date(1_000));

    renameSession("editable", "  Better title  ", options);
    expect(readSessionTitle("editable", options)).toBe("Better title");
    expect(statSync(store.filePath).mtimeMs).toBe(1_000);
    expect(() => renameSession("missing", "Title", options)).toThrow(/not found/);
    expect(() => renameSession("editable", "   ", options)).toThrow(/cannot be empty/);

    expect(deleteSession("editable", options)).toBe(true);
    expect(deleteSession("editable", options)).toBe(false);
    expect(readSessionMessages("editable", options)).toEqual([]);
    expect(listSessions(options)).toEqual([]);
  });

  test("replaces replayed messages with the latest compacted context", () => {
    const options = location(makeTempDir());
    const store = new FileSessionStore({
      ...options,
      id: "compacted",
      cwd: "/work",
      model: "m",
      provider: "mock",
    });

    store.appendMessage({ role: "user", content: "old question" });
    store.appendMessage({ role: "assistant", content: "old answer" });
    store.appendContext([
      { role: "user", content: "[Context summary of earlier conversation]\n\nold summary" },
      { role: "user", content: "recent question" },
    ]);
    store.appendMessage({ role: "assistant", content: "recent answer" });

    expect(readSessionMessages("compacted", options)).toEqual([
      { role: "user", content: "[Context summary of earlier conversation]\n\nold summary" },
      { role: "user", content: "recent question" },
      { role: "assistant", content: "recent answer" },
    ]);
  });

  test("lists sessions newest first and finds the latest", () => {
    const dir = makeTempDir();
    const options = location(dir);
    const older = new FileSessionStore({
      ...options,
      id: "older",
      cwd: "/work",
      model: "m",
      provider: "mock",
    });
    older.appendMessage({ role: "user", content: "old" });
    utimesSync(older.filePath, new Date(1_000), new Date(1_000));

    const newer = new FileSessionStore({
      ...options,
      id: "newer",
      cwd: "/work",
      model: "m",
      provider: "mock",
    });
    newer.appendMessage({ role: "user", content: "new" });
    utimesSync(newer.filePath, new Date(2_000), new Date(2_000));

    expect(listSessionIds(options)).toEqual(["newer", "older"]);
    expect(latestSessionId(options)).toBe("newer");
  });

  test("scopes listings and latest selection to the same project root", () => {
    const dir = makeTempDir();
    const options = location(dir);
    const repo = join(dir, "repo");
    const nested = join(repo, "packages", "app");
    const other = join(dir, "other");
    mkdirSync(join(repo, ".git"), { recursive: true });
    mkdirSync(nested, { recursive: true });
    mkdirSync(join(other, ".git"), { recursive: true });

    const rootSession = new FileSessionStore({
      ...options,
      id: "root",
      cwd: repo,
      model: "m",
      provider: "mock",
    });
    rootSession.appendMessage({ role: "user", content: "root" });
    utimesSync(rootSession.filePath, new Date(1_000), new Date(1_000));

    const nestedSession = new FileSessionStore({
      ...options,
      id: "nested",
      cwd: nested,
      model: "m",
      provider: "mock",
    });
    nestedSession.appendMessage({ role: "user", content: "nested" });
    utimesSync(nestedSession.filePath, new Date(2_000), new Date(2_000));

    const otherSession = new FileSessionStore({
      ...options,
      id: "other",
      cwd: other,
      model: "m",
      provider: "mock",
    });
    otherSession.appendMessage({ role: "user", content: "other" });
    utimesSync(otherSession.filePath, new Date(3_000), new Date(3_000));

    expect(listSessions(options).map((summary) => summary.id)).toEqual([
      "other",
      "nested",
      "root",
    ]);
    expect(listSessions({ ...options, cwd: nested }).map((summary) => summary.id)).toEqual([
      "nested",
      "root",
    ]);
    expect(listSessions({ ...options, cwd: other }).map((summary) => summary.id)).toEqual([
      "other",
    ]);
    expect(latestSessionId({ ...options, cwd: nested })).toBe("nested");
  });

  test("summarizes sessions with titles, metadata, and recent usage", () => {
    const dir = makeTempDir();
    const options = location(dir);
    const older = new FileSessionStore({
      ...options,
      id: "older",
      cwd: "/work/old",
      model: "m",
      provider: "mock",
    });
    older.appendMessage({ role: "user", content: "old" });
    older.setTitle("Old task");
    older.appendTurn({ stopReason: "model", steps: 1, usage: usage(3, 4) });
    utimesSync(older.filePath, new Date(1_000), new Date(1_000));

    const newer = new FileSessionStore({
      ...options,
      id: "newer",
      cwd: "/work/new",
      model: "m",
      provider: "mock",
    });
    newer.appendMessage({ role: "user", content: "new" });
    newer.appendTurn({ stopReason: "model", steps: 2, usage: usage(5, 6) });
    utimesSync(newer.filePath, new Date(2_000), new Date(2_000));

    const summaries = listSessions(options);
    expect(summaries.map((summary) => summary.id)).toEqual(["newer", "older"]);
    expect(summaries[0]?.cwd).toBe("/work/new");
    expect(summaries[0]?.title).toBeUndefined();
    expect(summaries[1]?.title).toBe("Old task");
    expect(readSessionUsage("newer", options)).toEqual(usage(5, 6));
  });

  test("returns no messages for missing sessions and rejects unsafe ids", () => {
    const options = location(makeTempDir());
    expect(readSessionMessages("missing", options)).toEqual([]);
    expect(() => sessionFilePath("../escape", options)).toThrow(/Invalid session id/);
  });
});
