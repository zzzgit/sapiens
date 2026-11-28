import { realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

export const SANDBOX_MODES = ["auto", "off", "required"] as const;

export type SandboxMode = (typeof SANDBOX_MODES)[number];

export type SandboxBackend = "seatbelt" | "bubblewrap" | "none";

export interface SandboxCommand {
  cmd: readonly string[];
  cwd: string;
  env?: Record<string, string | undefined>;
}

export interface Sandbox {
  readonly backend: SandboxBackend;
  readonly active: boolean;
  wrap(command: SandboxCommand): SandboxCommand;
}

export interface CreateSandboxOptions {
  workspace: string;
  mode?: SandboxMode;
  network?: boolean;
  platform?: NodeJS.Platform;
  which?: (command: string) => string | null;
  tempDir?: string;
}

export interface SeatbeltProfileOptions {
  workspace: string;
  tempDir: string;
  network?: boolean;
}

const DEV_WRITE_ALLOWANCES = [
  "/dev/null",
  "/dev/stdout",
  "/dev/stderr",
  "/dev/tty",
  "/dev/dtracehelper",
] as const;

function canonical(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

function sbplString(value: string): string {
  return `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
}

function uniquePaths(paths: readonly string[]): string[] {
  return [...new Set(paths.map(canonical))];
}

export function buildSeatbeltProfile(options: SeatbeltProfileOptions): string {
  const writableRoots = uniquePaths([
    options.workspace,
    options.tempDir,
    "/tmp",
    "/var/tmp",
  ]);

  const rules = [
    "(version 1)",
    "(allow default)",
    "(deny file-write*)",
    ...writableRoots.map((root) => `(allow file-write* (subpath ${sbplString(root)}))`),
    ...DEV_WRITE_ALLOWANCES.map((path) => `(allow file-write* (literal ${sbplString(path)}))`),
    '(allow file-write* (subpath "/dev/fd"))',
  ];

  if (options.network === false) {
    rules.push("(deny network*)");
  }

  return rules.join("\n");
}

export function buildBubblewrapArgs(options: {
  bwrap: string;
  workspace: string;
  network?: boolean;
}): string[] {
  const args = [
    options.bwrap,
    "--die-with-parent",
    "--ro-bind",
    "/",
    "/",
    "--bind",
    options.workspace,
    options.workspace,
    "--dev",
    "/dev",
    "--proc",
    "/proc",
    "--tmpfs",
    "/tmp",
  ];
  if (options.network === false) {
    args.push("--unshare-net");
  }
  return args;
}

function noneSandbox(): Sandbox {
  return {
    backend: "none",
    active: false,
    wrap: (command) => command,
  };
}

function seatbeltSandbox(
  sandboxExec: string,
  workspace: string,
  tempDir: string,
  network: boolean,
): Sandbox {
  const profile = buildSeatbeltProfile({ workspace, tempDir, network });
  return {
    backend: "seatbelt",
    active: true,
    wrap: (command) => ({
      ...command,
      cmd: [sandboxExec, "-p", profile, "--", ...command.cmd],
    }),
  };
}

function bubblewrapSandbox(bwrap: string, workspace: string, network: boolean): Sandbox {
  return {
    backend: "bubblewrap",
    active: true,
    wrap: (command) => ({
      ...command,
      cmd: [
        ...buildBubblewrapArgs({ bwrap, workspace, network }),
        "--chdir",
        command.cwd,
        "--",
        ...command.cmd,
      ],
    }),
  };
}

export function createSandbox(options: CreateSandboxOptions): Sandbox {
  const mode = options.mode ?? "auto";
  if (mode === "off") {
    return noneSandbox();
  }

  const platform = options.platform ?? process.platform;
  const which = options.which ?? ((command: string) => Bun.which(command));
  const network = options.network ?? true;
  const workspace = canonical(options.workspace);
  const tempDir = canonical(options.tempDir ?? tmpdir());

  if (platform === "darwin") {
    const sandboxExec = which("sandbox-exec");
    if (sandboxExec !== null) {
      return seatbeltSandbox(sandboxExec, workspace, tempDir, network);
    }
  } else if (platform === "linux") {
    const bwrap = which("bwrap");
    if (bwrap !== null) {
      return bubblewrapSandbox(bwrap, workspace, network);
    }
  }

  if (mode === "required") {
    throw new Error(
      `No OS sandbox backend is available on ${platform}. Install sandbox-exec (macOS) or bubblewrap (Linux), or set sandbox.mode to "auto" or "off".`,
    );
  }

  return noneSandbox();
}

export function describeSandbox(sandbox: Sandbox): string {
  if (!sandbox.active) {
    return "none";
  }
  return sandbox.backend;
}
