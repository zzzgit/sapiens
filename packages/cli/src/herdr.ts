import { spawn } from "node:child_process";

/**
 * Self-reported Herdr integration.
 *
 * Herdr exposes `HERDR_ENV`, `HERDR_PANE_ID`, `HERDR_BIN_PATH`, and
 * `HERDR_SOCKET_PATH` to every process in a pane. Passing those through
 * `pane report-agent` makes Sapiens a first-class agent in the sidebar,
 * `herdr agent list`, notifications, and session restore.
 *
 * Requires Herdr 0.9.2 or later: older versions reject resume commands.
 *
 * See https://herdr.dev/docs/add-herdr-support/
 */

export type HerdrAgentState = "idle" | "working" | "blocked";

export const HERDR_SOURCE = "sapiens";
export const HERDR_AGENT = "sapiens";
export const HERDR_REPORT_TIMEOUT_MS = 1500;

const RESUME_MAX_ARGS = 64;
const RESUME_MAX_BYTES = 8 * 1024;

export interface HerdrContext {
  binPath: string;
  paneId: string;
}

/** Returns the pane context only when Sapiens is actually running inside Herdr. */
export function detectHerdr(
  env: Record<string, string | undefined>,
): HerdrContext | undefined {
  if (env.HERDR_ENV !== "1") {
    return undefined;
  }
  const binPath = env.HERDR_BIN_PATH;
  const paneId = env.HERDR_PANE_ID;
  if (binPath === undefined || binPath.length === 0) {
    return undefined;
  }
  if (paneId === undefined || paneId.length === 0) {
    return undefined;
  }
  return { binPath, paneId };
}

export type HerdrCommandRunner = (
  binPath: string,
  args: readonly string[],
) => void | Promise<void>;

export interface HerdrReportOptions {
  message?: string;
}

export interface HerdrReporter {
  readonly enabled: boolean;
  report(state: HerdrAgentState, options?: HerdrReportOptions): void;
  release(): void;
  flush(): Promise<void>;
}

export interface HerdrReporterOptions {
  env: Record<string, string | undefined>;
  sessionId?: string;
  resumeArgv?: readonly string[];
  source?: string;
  agent?: string;
  run?: HerdrCommandRunner;
  now?: () => number;
}

export interface SapiensResumeArgvOptions {
  sessionId: string;
  modelId?: string;
  cwd?: string;
}

function hasControlCharacter(value: string): boolean {
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) {
      return true;
    }
  }
  return false;
}

function byteLength(value: string): number {
  return Buffer.byteLength(value, "utf8");
}

/**
 * Herdr rejects resume commands with apostrophes, control characters, a path
 * as the first word, more than 64 arguments, or more than 8 KiB in total.
 */
export function isValidResumeArgv(argv: readonly string[] | undefined): boolean {
  if (argv === undefined || argv.length === 0 || argv.length > RESUME_MAX_ARGS) {
    return false;
  }
  const [command, ...rest] = argv;
  if (command === undefined || command.length === 0) {
    return false;
  }
  if (command.includes("/") || command.includes("\\") || command.includes("'")) {
    return false;
  }
  if (hasControlCharacter(command)) {
    return false;
  }
  let bytes = byteLength(command);
  for (const argument of rest) {
    if (argument.includes("'") || hasControlCharacter(argument)) {
      return false;
    }
    bytes += byteLength(argument) + 1;
  }
  return bytes <= RESUME_MAX_BYTES;
}

/** Builds the command Herdr runs to reopen the current TUI session after a restart. */
export function buildSapiensResumeArgv(
  options: SapiensResumeArgvOptions,
): string[] | undefined {
  const minimal = ["sapiens", "--session", options.sessionId];
  const argv = [...minimal];
  if (options.modelId !== undefined && options.modelId.length > 0) {
    argv.push("--model", options.modelId);
  }
  if (options.cwd !== undefined && options.cwd.length > 0) {
    const withCwd = [...argv, "--cwd", options.cwd];
    if (isValidResumeArgv(withCwd)) {
      return withCwd;
    }
  }
  if (isValidResumeArgv(argv)) {
    return argv;
  }
  return isValidResumeArgv(minimal) ? minimal : undefined;
}

function defaultRun(binPath: string, args: readonly string[]): Promise<void> {
  return new Promise<void>((resolve) => {
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(binPath, [...args], {
        stdio: "ignore",
        windowsHide: true,
        timeout: HERDR_REPORT_TIMEOUT_MS,
        killSignal: "SIGKILL",
      });
    } catch {
      resolve();
      return;
    }
    // Failures are expected (missing binary) and must never affect Sapiens.
    child.once("error", () => resolve());
    child.once("close", () => resolve());
  });
}

function createSequence(now: () => number): () => number {
  let last = 0;
  return () => {
    const current = Math.max(0, Math.trunc(now()));
    last = current > last ? current : last + 1;
    return last;
  };
}

interface PendingReport {
  state: HerdrAgentState;
  message?: string;
}

function disabledReporter(): HerdrReporter {
  return {
    enabled: false,
    report: () => {},
    release: () => {},
    flush: async () => {},
  };
}

export function createHerdrReporter(options: HerdrReporterOptions): HerdrReporter {
  const context = detectHerdr(options.env);
  if (context === undefined) {
    return disabledReporter();
  }
  const { binPath, paneId } = context;

  const source = options.source ?? HERDR_SOURCE;
  const agent = options.agent ?? HERDR_AGENT;
  const sessionId = options.sessionId;
  const resumeArgv =
    options.resumeArgv !== undefined && isValidResumeArgv(options.resumeArgv)
      ? [...options.resumeArgv]
      : undefined;
  const run = options.run ?? defaultRun;
  const nextSeq = createSequence(options.now ?? Date.now);

  const inFlight = new Set<Promise<void>>();
  let pending: PendingReport | undefined;
  let draining = false;
  let released = false;

  function start(args: readonly string[]): Promise<void> {
    let result: void | Promise<void>;
    try {
      result = run(binPath, args);
    } catch {
      return Promise.resolve();
    }
    const promise = Promise.resolve(result).catch(() => undefined);
    inFlight.add(promise);
    void promise.finally(() => {
      inFlight.delete(promise);
    });
    return promise;
  }

  function reportArgs(report: PendingReport): string[] {
    const args = [
      "pane",
      "report-agent",
      paneId,
      "--source",
      source,
      "--agent",
      agent,
      "--state",
      report.state,
      "--seq",
      String(nextSeq()),
    ];
    if (report.message !== undefined && report.message.length > 0) {
      args.push("--message", report.message);
    }
    if (sessionId !== undefined && sessionId.length > 0) {
      args.push("--agent-session-id", sessionId);
    }
    if (resumeArgv !== undefined) {
      args.push("--", ...resumeArgv);
    }
    return args;
  }

  function pump(): void {
    if (draining || pending === undefined || released) {
      return;
    }
    const next = pending;
    pending = undefined;
    draining = true;
    void start(reportArgs(next)).finally(() => {
      draining = false;
      pump();
    });
  }

  return {
    enabled: true,

    report(state, reportOptions = {}) {
      if (released) {
        return;
      }
      // Keep only the newest state while a report is in flight.
      pending = {
        state,
        ...(reportOptions.message !== undefined ? { message: reportOptions.message } : {}),
      };
      pump();
    },

    release() {
      if (released) {
        return;
      }
      released = true;
      pending = undefined;
      const args = [
        "pane",
        "release-agent",
        paneId,
        "--source",
        source,
        "--agent",
        agent,
        "--seq",
        String(nextSeq()),
      ];
      void start(args);
    },

    async flush() {
      for (;;) {
        pump();
        if (pending === undefined && inFlight.size === 0) {
          return;
        }
        const current = [...inFlight];
        if (current.length === 0) {
          if (pending === undefined) {
            return;
          }
          continue;
        }
        await Promise.all(current);
      }
    },
  };
}
