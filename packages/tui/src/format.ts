import { homedir } from "node:os";
import { formatCost, usageCost } from "@sapiens/core";
import type { TuiUsage } from "./types";

export { formatCost, usageCost };

export const ZERO_USAGE: TuiUsage = {
  inputTokens: 0,
  outputTokens: 0,
  totalTokens: 0,
  cachedInputTokens: 0,
  reasoningTokens: 0,
};

export function addUsage(left: TuiUsage, right: TuiUsage): TuiUsage {
  return {
    inputTokens: left.inputTokens + right.inputTokens,
    outputTokens: left.outputTokens + right.outputTokens,
    totalTokens: left.totalTokens + right.totalTokens,
    cachedInputTokens: left.cachedInputTokens + right.cachedInputTokens,
    reasoningTokens: left.reasoningTokens + right.reasoningTokens,
  };
}

function trimFixed(value: string): string {
  return value.replace(/\.0$/, "");
}

export function formatTokens(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) {
    return "0";
  }
  if (tokens < 1000) {
    return String(Math.round(tokens));
  }
  if (tokens < 1_000_000) {
    return `${trimFixed((tokens / 1000).toFixed(1))}k`;
  }
  return `${trimFixed((tokens / 1_000_000).toFixed(1))}M`;
}

export function displayPath(cwd: string, home: string = homedir()): string {
  const normalizedHome = home.replace(/\/+$/, "");
  if (normalizedHome.length === 0) {
    return cwd;
  }
  if (cwd === normalizedHome) {
    return "~";
  }
  if (cwd.startsWith(`${normalizedHome}/`)) {
    return `~${cwd.slice(normalizedHome.length)}`;
  }
  return cwd;
}

function cap(value: string, max: number): string {
  if (value.length <= max) {
    return value;
  }
  return `${value.slice(0, Math.max(0, max - 1))}…`;
}

export function summarizeToolInput(input: unknown, max = 100): string {
  if (input === null || input === undefined) {
    return "";
  }
  if (typeof input === "string") {
    return cap(input, max);
  }
  if (typeof input === "object") {
    const record = input as Record<string, unknown>;
    const preferred = ["path", "filePath", "file", "pattern", "query", "url", "command", "name"];
    const parts: string[] = [];
    for (const key of preferred) {
      const value = record[key];
      if (typeof value === "string" && value.length > 0) {
        parts.push(value);
      }
    }
    if (parts.length > 0) {
      return cap(parts.join(" "), max);
    }
  }
  try {
    const text = JSON.stringify(input);
    return text === undefined ? "" : cap(text, max);
  } catch {
    return "";
  }
}

function asRecord(input: unknown): Record<string, unknown> {
  return typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {};
}

function firstString(record: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.length > 0) {
      return value;
    }
  }
  return undefined;
}

export interface ToolPresentation {
  title: string;
  detail?: string;
}

/** Human-readable title for a tool card, mirroring OpenCode's per-tool titles. */
export function toolPresentation(name: string, input: unknown, max = 100): ToolPresentation {
  const record = asRecord(input);
  const path = firstString(record, ["path", "filePath", "file"]);
  switch (name) {
    case "bash": {
      const command = firstString(record, ["command"]);
      const description = firstString(record, ["description"]);
      const title = description ?? command ?? "Shell";
      return command === undefined ? { title } : { title, detail: `$ ${command}` };
    }
    case "write":
      return { title: path === undefined ? "Write file" : `Wrote ${path}` };
    case "edit":
      return { title: path === undefined ? "Edit file" : `Edit ${path}` };
    case "read":
      return { title: path === undefined ? "Read file" : `Read ${path}` };
    case "glob": {
      const pattern = firstString(record, ["pattern"]);
      if (pattern === undefined) {
        return { title: "Glob" };
      }
      const location = firstString(record, ["path"]);
      return {
        title: location === undefined ? `Glob "${pattern}"` : `Glob "${pattern}" in ${location}`,
      };
    }
    case "grep": {
      const pattern = firstString(record, ["pattern"]);
      if (pattern === undefined) {
        return { title: "Grep" };
      }
      const location = firstString(record, ["glob", "path"]);
      return {
        title: location === undefined ? `Grep "${pattern}"` : `Grep "${pattern}" in ${location}`,
      };
    }
    case "webfetch": {
      const url = firstString(record, ["url"]);
      return { title: url === undefined ? "WebFetch" : `WebFetch ${url}` };
    }
    case "todo":
      return { title: "Update todo list" };
    default: {
      const summary = summarizeToolInput(input, max);
      return { title: summary.length === 0 ? name : `${name} ${summary}` };
    }
  }
}

export function formatDuration(ms: number): string {
  if (ms < 1000) {
    return `${Math.max(0, Math.round(ms))}ms`;
  }
  return `${(ms / 1000).toFixed(1)}s`;
}

/** Compact "when" label for the session picker, like opencode's list. */
export function formatRelativeTime(input: number, now: number = Date.now()): string {
  const delta = Math.max(0, now - input);
  const minutes = Math.floor(delta / 60_000);
  if (minutes < 1) {
    return "just now";
  }
  if (minutes < 60) {
    return `${minutes}m ago`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `${hours}h ago`;
  }
  const days = Math.floor(hours / 24);
  if (days < 7) {
    return `${days}d ago`;
  }
  return new Date(input).toLocaleDateString();
}

export function formatTimestamp(input: number, now: number = Date.now()): string {
  const date = new Date(input);
  const current = new Date(now);
  const time = date.toLocaleTimeString(undefined, { timeStyle: "short" });
  const isToday =
    date.getFullYear() === current.getFullYear() &&
    date.getMonth() === current.getMonth() &&
    date.getDate() === current.getDate();
  return isToday ? time : `${time} · ${date.toLocaleDateString()}`;
}

export interface TruncateLimits {
  maxLines?: number;
  maxChars?: number;
}

export interface TruncatedOutput {
  text: string;
  truncated: boolean;
  totalLines: number;
  hiddenLines: number;
}

export function truncateOutput(text: string, limits: TruncateLimits = {}): TruncatedOutput {
  const maxLines = limits.maxLines ?? 2000;
  const maxChars = limits.maxChars ?? 50_000;
  const lines = text.split("\n");
  const totalLines = lines.length;

  let keptLines = lines;
  let hiddenLines = 0;
  if (totalLines > maxLines) {
    keptLines = lines.slice(0, maxLines);
    hiddenLines = totalLines - maxLines;
  }

  let joined = keptLines.join("\n");
  let charTruncated = false;
  if (joined.length > maxChars) {
    joined = `${joined.slice(0, Math.max(0, maxChars - 1))}…`;
    charTruncated = true;
  }

  return {
    text: joined,
    truncated: hiddenLines > 0 || charTruncated,
    totalLines,
    hiddenLines,
  };
}
