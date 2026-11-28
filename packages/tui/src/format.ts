import { homedir } from "node:os";
import type { TuiPricing, TuiUsage } from "./types";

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

export function usageCost(usage: TuiUsage, pricing: TuiPricing | undefined): number | undefined {
  if (pricing === undefined) {
    return undefined;
  }
  const cached = Math.min(usage.cachedInputTokens, usage.inputTokens);
  const uncached = Math.max(0, usage.inputTokens - cached);
  const cachedPrice = pricing.cachedInputPer1M ?? pricing.inputPer1M;
  return (
    (uncached * pricing.inputPer1M +
      cached * cachedPrice +
      usage.outputTokens * pricing.outputPer1M) /
    1_000_000
  );
}

export function formatCost(usage: TuiUsage, pricing: TuiPricing | undefined): string | undefined {
  const cost = usageCost(usage, pricing);
  if (cost === undefined || cost <= 0) {
    return undefined;
  }
  if (cost < 0.0001) {
    return "<$0.0001";
  }
  return `$${cost.toFixed(4)}`;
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

export function formatDuration(ms: number): string {
  if (ms < 1000) {
    return `${Math.max(0, Math.round(ms))}ms`;
  }
  return `${(ms / 1000).toFixed(1)}s`;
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
