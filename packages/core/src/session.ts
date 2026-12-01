import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { PermissionRule } from "@sapiens/config";
import type { NormalizedUsage } from "@sapiens/providers";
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

export function latestSessionId(options: SessionLocationOptions = {}): string | undefined {
  return listSessionIds(options)[0];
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
