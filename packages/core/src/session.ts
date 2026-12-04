import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
} from "node:fs";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { PermissionRule } from "@sapiens/config";
import type { NormalizedUsage } from "@sapiens/providers";
import { findProjectRoot } from "./instructions";
import type { PermissionAudit } from "./permissions";
import type { AgentMessage } from "./types";

export const SESSION_FILE_EXTENSION = ".jsonl";

export interface SessionMetadata {
  id: string;
  createdAt: string;
  cwd: string;
  model: string;
  provider: string;
  version?: string;
  title?: string;
}

export interface SessionHeader extends SessionMetadata {
  type: "session";
}

export interface SessionSummary {
  id: string;
  updatedAt: number;
  createdAt: string;
  cwd: string;
  model: string;
  provider: string;
  title?: string;
}

export type SessionRecord =
  | SessionHeader
  | { type: "title"; at: string; title: string }
  | { type: "message"; at: string; message: AgentMessage }
  | { type: "context"; at: string; messages: AgentMessage[] }
  | { type: "permission"; at: string; audit: PermissionAudit }
  | { type: "approval"; at: string; rule: PermissionRule }
  | {
      type: "turn";
      at: string;
      stopReason: string;
      steps: number;
      usage: NormalizedUsage;
    };

export interface SessionLocationOptions {
  env?: Record<string, string | undefined>;
  homeDir?: string;
}

export interface SessionListOptions extends SessionLocationOptions {
  /**
   * When set, only sessions belonging to the same project (git root) are
   * returned. Sessions outside that project stay on disk but are not listed.
   */
  cwd?: string;
}

export interface FileSessionStoreOptions extends SessionLocationOptions {
  cwd: string;
  model: string;
  provider: string;
  version?: string;
  id?: string;
}

const SESSION_ID_PATTERN = /^[A-Za-z0-9._-]+$/;

export function generateSessionId(): string {
  return randomUUID().slice(0, 8);
}

export function resolveSessionsDirectory(options: SessionLocationOptions = {}): string {
  const env = options.env ?? process.env;
  const override = env.SAPIENS_SESSIONS_DIR?.trim();
  if (override !== undefined && override.length > 0) {
    return override;
  }
  const dataHome = env.XDG_DATA_HOME?.trim();
  const homeDir = options.homeDir ?? homedir();
  const base = dataHome !== undefined && dataHome.length > 0 ? dataHome : join(homeDir, ".local", "share");
  return join(base, "sapiens", "sessions");
}

export function sessionFilePath(id: string, options: SessionLocationOptions = {}): string {
  if (!SESSION_ID_PATTERN.test(id)) {
    throw new Error(`Invalid session id "${id}".`);
  }
  return join(resolveSessionsDirectory(options), `${id}${SESSION_FILE_EXTENSION}`);
}

export function listSessionIds(options: SessionLocationOptions = {}): string[] {
  const directory = resolveSessionsDirectory(options);
  let entries: string[];
  try {
    entries = readdirSync(directory);
  } catch {
    return [];
  }

  return entries
    .filter((entry) => entry.endsWith(SESSION_FILE_EXTENSION))
    .flatMap((entry) => {
      try {
        return [
          {
            id: entry.slice(0, -SESSION_FILE_EXTENSION.length),
            mtime: statSync(join(directory, entry)).mtimeMs,
          },
        ];
      } catch {
        return [];
      }
    })
    .sort((left, right) => right.mtime - left.mtime)
    .map((entry) => entry.id);
}

export function latestSessionId(options: SessionListOptions = {}): string | undefined {
  return listSessions(options)[0]?.id;
}

/** Saved sessions, newest first, with the metadata the picker needs to list them. */
export function listSessions(options: SessionListOptions = {}): SessionSummary[] {
  const directory = resolveSessionsDirectory(options);
  const projectRoot = options.cwd !== undefined ? findProjectRoot(options.cwd) : undefined;
  let entries: string[];
  try {
    entries = readdirSync(directory);
  } catch {
    return [];
  }

  const summaries: SessionSummary[] = [];
  for (const entry of entries) {
    if (!entry.endsWith(SESSION_FILE_EXTENSION)) {
      continue;
    }
    const id = entry.slice(0, -SESSION_FILE_EXTENSION.length);
    if (!SESSION_ID_PATTERN.test(id)) {
      continue;
    }

    let updatedAt: number;
    try {
      updatedAt = statSync(join(directory, entry)).mtimeMs;
    } catch {
      continue;
    }

    let header: SessionHeader | undefined;
    let title: string | undefined;
    for (const record of readSessionRecords(id, options)) {
      if (record.type === "session") {
        header = record;
        if (record.title !== undefined) {
          title = record.title;
        }
      } else if (record.type === "title") {
        title = record.title;
      }
    }

    const cwd = header?.cwd ?? "";
    if (projectRoot !== undefined && (cwd.length === 0 || findProjectRoot(cwd) !== projectRoot)) {
      continue;
    }

    summaries.push({
      id,
      updatedAt,
      createdAt: header?.createdAt ?? "",
      cwd,
      model: header?.model ?? "",
      provider: header?.provider ?? "",
      ...(title !== undefined ? { title } : {}),
    });
  }

  return summaries.sort((left, right) => right.updatedAt - left.updatedAt);
}

export function readSessionRecords(
  id: string,
  options: SessionLocationOptions = {},
): SessionRecord[] {
  const path = sessionFilePath(id, options);
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return [];
  }

  const records: SessionRecord[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (line.trim().length === 0) {
      continue;
    }
    try {
      records.push(JSON.parse(line) as SessionRecord);
    } catch {
      // Skip corrupt lines rather than failing the whole resume.
    }
  }
  return records;
}

export function readSessionTitle(
  id: string,
  options: SessionLocationOptions = {},
): string | undefined {
  let title: string | undefined;
  for (const record of readSessionRecords(id, options)) {
    if (record.type === "session" && record.title !== undefined) {
      title = record.title;
    } else if (record.type === "title") {
      title = record.title;
    }
  }
  return title;
}

export function readSessionMessages(
  id: string,
  options: SessionLocationOptions = {},
): AgentMessage[] {
  let messages: AgentMessage[] = [];
  for (const record of readSessionRecords(id, options)) {
    if (record.type === "message") {
      messages.push(record.message);
    } else if (record.type === "context") {
      messages = [...record.messages];
    }
  }
  return messages;
}

/** Sums the normalized usage recorded by every completed turn in a session. */
export function readSessionUsage(
  id: string,
  options: SessionLocationOptions = {},
): NormalizedUsage {
  const usage: NormalizedUsage = {
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    cachedInputTokens: 0,
    reasoningTokens: 0,
  };
  for (const record of readSessionRecords(id, options)) {
    if (record.type !== "turn") {
      continue;
    }
    usage.inputTokens += record.usage.inputTokens;
    usage.outputTokens += record.usage.outputTokens;
    usage.totalTokens += record.usage.totalTokens;
    usage.cachedInputTokens += record.usage.cachedInputTokens;
    usage.reasoningTokens += record.usage.reasoningTokens;
  }
  return usage;
}

export function readSessionApprovals(
  id: string,
  options: SessionLocationOptions = {},
): PermissionRule[] {
  const approvals: PermissionRule[] = [];
  const seen = new Set<string>();
  for (const record of readSessionRecords(id, options)) {
    if (record.type !== "approval") {
      continue;
    }
    const key = `${record.rule.action}\u0000${record.rule.resource}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    approvals.push(record.rule);
  }
  return approvals;
}

/** Deletes a saved session. Returns false when it was already gone. */
export function deleteSession(id: string, options: SessionLocationOptions = {}): boolean {
  const path = sessionFilePath(id, options);
  try {
    rmSync(path);
    return true;
  } catch (error) {
    if ((error as { code?: string }).code === "ENOENT") {
      return false;
    }
    throw error;
  }
}

/** Appends a title record to a saved session, replacing any earlier title. */
export function renameSession(
  id: string,
  title: string,
  options: SessionLocationOptions = {},
): void {
  const trimmed = title.trim();
  if (trimmed.length === 0) {
    throw new Error("Session title cannot be empty.");
  }
  const path = sessionFilePath(id, options);
  if (!existsSync(path)) {
    throw new Error(`Session "${id}" not found.`);
  }
  // Renaming is metadata-only; keep the original timestamp so the picker
  // does not reorder itself under the cursor.
  const stats = statSync(path);
  appendFileSync(
    path,
    `${JSON.stringify({ type: "title", at: new Date().toISOString(), title: trimmed })}\n`,
    { encoding: "utf8", mode: 0o600 },
  );
  utimesSync(path, stats.atime, stats.mtime);
}

export class FileSessionStore {
  readonly id: string;
  readonly filePath: string;

  private readonly metadata: SessionMetadata;
  private initialized = false;

  constructor(options: FileSessionStoreOptions) {
    this.id = options.id ?? generateSessionId();
    this.filePath = sessionFilePath(this.id, options);
    this.metadata = {
      id: this.id,
      createdAt: new Date().toISOString(),
      cwd: options.cwd,
      model: options.model,
      provider: options.provider,
      ...(options.version !== undefined ? { version: options.version } : {}),
    };
  }

  private ensureInitialized(): void {
    if (this.initialized) {
      return;
    }
    mkdirSync(dirname(this.filePath), { recursive: true, mode: 0o700 });
    if (!existsSync(this.filePath)) {
      appendFileSync(
        this.filePath,
        `${JSON.stringify({ type: "session", ...this.metadata })}\n`,
        { encoding: "utf8", mode: 0o600 },
      );
    }
    this.initialized = true;
  }

  private append(record: SessionRecord): void {
    this.ensureInitialized();
    appendFileSync(this.filePath, `${JSON.stringify(record)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
  }

  appendMessage(message: AgentMessage): void {
    this.append({ type: "message", at: new Date().toISOString(), message });
  }

  appendMessages(messages: readonly AgentMessage[]): void {
    for (const message of messages) {
      this.appendMessage(message);
    }
  }

  appendContext(messages: readonly AgentMessage[]): void {
    this.append({ type: "context", at: new Date().toISOString(), messages: [...messages] });
  }

  appendAudit(audit: PermissionAudit): void {
    this.append({ type: "permission", at: new Date().toISOString(), audit });
  }

  appendApproval(rule: PermissionRule): void {
    this.append({ type: "approval", at: new Date().toISOString(), rule });
  }

  setTitle(title: string): void {
    this.append({ type: "title", at: new Date().toISOString(), title });
  }

  appendTurn(turn: {
    stopReason: string;
    steps: number;
    usage: NormalizedUsage;
  }): void {
    this.append({ type: "turn", at: new Date().toISOString(), ...turn });
  }
}

export function createFileSessionStore(options: FileSessionStoreOptions): FileSessionStore {
  return new FileSessionStore(options);
}
