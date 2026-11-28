import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { resolve, sep } from "node:path";
import { displayPath } from "./format";
import type { TranscriptEntry } from "./transcript";

/** Tools that mutate files. `bash` can too, but not in a way the TUI can detect. */
export const EDIT_TOOL_NAMES: ReadonlySet<string> = new Set(["edit", "write"]);

export interface ModifiedFile {
  path: string;
  changes: number;
}

/** A file's state when this session first touched it. */
interface Snapshot {
  existed: boolean;
  /** Content hash, absent for files that could not be read. */
  hash?: string;
}

/**
 * Files the sidebar lists under `Modified files`: successful `edit`/`write`
 * calls, narrowed to the ones whose net effect on disk is still there.
 *
 * Tool calls alone cannot answer that, because a later call can undo an earlier
 * one without leaving a trace — a file edited back to its original text, or a
 * file created and then deleted, look exactly like a file that was changed.
 * So the tracker hashes each file just before a mutating tool runs (the first
 * capture wins), then compares the current disk state against that baseline:
 *
 * - existed, changed, and still changed → listed
 * - existed, changed, and restored → dropped
 * - did not exist, created (and maybe edited) → listed
 * - did not exist, created, and deleted again → dropped
 * - existed, changed, and deleted → listed: the deletion is the change
 */
export interface ModifiedFileTracker {
  /** Records a file's state before a mutating tool runs. The first capture wins. */
  capture(cwd: string, summary: string): void;
  /** Forgets cached filesystem reads; call after events that may change files. */
  invalidate(): void;
  /** Files with a net change, in first-touched order. */
  collect(entries: readonly TranscriptEntry[], cwd: string): ModifiedFile[];
  /** Forgets every baseline, for a new or reopened session. */
  clear(): void;
}

/** Paths are shown relative to the working directory, or `~`-shortened when outside it. */
function sidebarPath(cwd: string, path: string): string {
  if (!path.startsWith(cwd)) {
    return displayPath(path);
  }
  const relative = path.slice(cwd.length).replace(/^[/\\]/, "");
  return relative.length > 0 ? relative : ".";
}

/** Mirrors the tools' path resolution so a `~/...` write lands on the right file. */
function absolutePath(cwd: string, path: string): string {
  if (path === "~") {
    return homedir();
  }
  if (path.startsWith(`~${sep}`) || path.startsWith("~/")) {
    return resolve(homedir(), path.slice(2));
  }
  return resolve(cwd, path);
}

function hashFile(path: string): string | undefined {
  try {
    return createHash("sha256").update(readFileSync(path)).digest("hex");
  } catch {
    return undefined;
  }
}

function readSnapshot(path: string): Snapshot {
  try {
    const stat = statSync(path);
    if (!stat.isFile()) {
      return { existed: true };
    }
  } catch {
    return { existed: false };
  }
  const hash = hashFile(path);
  return hash === undefined ? { existed: true } : { existed: true, hash };
}

/**
 * Whether the change survives. Without a baseline — rows rebuilt from a resumed
 * session's history — a missing file is dropped: it cannot be told apart from a
 * file this TUI created and later removed.
 */
function hasNetChange(baseline: Snapshot | undefined, current: Snapshot): boolean {
  if (current.existed) {
    if (baseline === undefined || !baseline.existed) {
      return true;
    }
    return current.hash !== baseline.hash;
  }
  return baseline?.existed === true;
}

export function createModifiedFileTracker(): ModifiedFileTracker {
  const baselines = new Map<string, Snapshot>();
  const states = new Map<string, Snapshot>();

  function currentState(path: string): Snapshot {
    const cached = states.get(path);
    if (cached !== undefined) {
      return cached;
    }
    const state = readSnapshot(path);
    states.set(path, state);
    return state;
  }

  return {
    capture(cwd, summary) {
      if (summary.length === 0) {
        return;
      }
      const path = absolutePath(cwd, summary);
      if (!baselines.has(path)) {
        // Read straight through: this must be the pre-mutation state, not a
        // cached read from before the tool started.
        baselines.set(path, readSnapshot(path));
      }
    },
    invalidate() {
      states.clear();
    },
    collect(entries, cwd) {
      const counts = new Map<string, number>();
      const paths = new Map<string, string>();
      for (const entry of entries) {
        if (entry.kind !== "tool" || entry.status !== "ok" || !EDIT_TOOL_NAMES.has(entry.name)) {
          continue;
        }
        const shown = sidebarPath(cwd, entry.summary);
        if (shown.length === 0) {
          continue;
        }
        counts.set(shown, (counts.get(shown) ?? 0) + 1);
        paths.set(shown, absolutePath(cwd, entry.summary));
      }
      return [...counts].flatMap(([path, changes]) => {
        const absolute = paths.get(path) ?? path;
        return hasNetChange(baselines.get(absolute), currentState(absolute))
          ? [{ path, changes }]
          : [];
      });
    },
    clear() {
      baselines.clear();
      states.clear();
    },
  };
}
