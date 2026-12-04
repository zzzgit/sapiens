import { z } from "zod";
import { assertNotAborted } from "./paths";
import type { ToolDefinition } from "./types";

export const BASH_DEFAULT_TIMEOUT_MS = 120_000;
export const BASH_MAX_TIMEOUT_MS = 600_000;
export const BASH_MAX_OUTPUT_CHARS = 20_000;

export const bashInputSchema = z
  .object({
    command: z.string().min(1).describe("Shell command to run in the working directory."),
    description: z
      .string()
      .min(1)
      .describe(
        "Clear, concise description of what this command does in 5-10 words. Shown as the tool card title.",
      ),
    timeoutMs: z
      .number()
      .int()
      .positive()
      .max(BASH_MAX_TIMEOUT_MS)
      .optional()
      .describe(
        `Timeout in milliseconds (default ${BASH_DEFAULT_TIMEOUT_MS}, max ${BASH_MAX_TIMEOUT_MS}).`,
      ),
  })
  .strict();

export type BashInput = z.infer<typeof bashInputSchema>;

function shellCommand(command: string): string[] {
  if (process.platform === "win32") {
    return [process.env.ComSpec ?? "cmd.exe", "/d", "/s", "/c", command];
  }
  return [process.env.SHELL ?? "/bin/bash", "-c", command];
}

function truncateOutput(text: string): string {
  if (text.length <= BASH_MAX_OUTPUT_CHARS) {
    return text;
  }
  const omitted = text.length - BASH_MAX_OUTPUT_CHARS;
  return `${text.slice(0, BASH_MAX_OUTPUT_CHARS)}\n\n[truncated ${omitted} characters]`;
}

function combineOutput(stdout: string, stderr: string): string {
  const parts: string[] = [];
  if (stdout.length > 0) {
    parts.push(stdout.replace(/\n+$/, ""));
  }
  if (stderr.length > 0) {
    parts.push(stderr.replace(/\n+$/, ""));
  }
  return parts.join("\n").trim();
}

export const bashTool: ToolDefinition = {
  name: "bash",
  description:
    "Run a shell command in the working directory and return its combined output and exit code. Prefer dedicated tools for reading, searching, and editing files. Long-running commands time out and output is capped.",
  inputSchema: bashInputSchema,
  readOnly: false,
  needsPermission: true,
  pathParams: [],
  async execute(rawInput, context) {
    const input = bashInputSchema.parse(rawInput);
    assertNotAborted(context.signal);

    const timeoutMs = input.timeoutMs ?? BASH_DEFAULT_TIMEOUT_MS;
    const detached = process.platform !== "win32";
    const base = {
      cmd: shellCommand(input.command),
      cwd: context.cwd,
      env: process.env,
    };
    const sandboxed = context.sandbox?.wrap(base) ?? base;
    const child = Bun.spawn({
      cmd: [...sandboxed.cmd],
      cwd: sandboxed.cwd,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      env: sandboxed.env ?? process.env,
      detached,
    });

    let timedOut = false;
    const kill = (): void => {
      try {
        if (detached) {
          process.kill(-child.pid, "SIGKILL");
        } else {
          child.kill();
        }
      } catch {
        // The process may already have exited.
      }
    };

    const onAbort = (): void => {
      kill();
    };
    context.signal?.addEventListener("abort", onAbort);
    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, timeoutMs);

    try {
      const [stdout, stderr, exitCode] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited,
      ]);

      if (context.signal?.aborted === true) {
        throw new Error("Command aborted");
      }
      if (timedOut) {
        throw new Error(`Command timed out after ${timeoutMs}ms`);
      }

      const output = combineOutput(stdout, stderr);
      const status = `exit ${exitCode}`;
      return output.length > 0 ? `${truncateOutput(output)}\n\n[${status}]` : `[${status}]`;
    } finally {
      clearTimeout(timer);
      context.signal?.removeEventListener("abort", onAbort);
    }
  },
};
