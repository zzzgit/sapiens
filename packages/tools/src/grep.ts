import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import {
  COMMON_IGNORED_DIRECTORIES,
  isCommonIgnored,
  isVcsMetadata,
  listGitVisibleFiles,
} from "./ignore";
import {
  assertNotAborted,
  isSensitivePath,
  relativeDisplayPath,
  resolveToolPath,
} from "./paths";
import type { ToolDefinition } from "./types";

export const GREP_MAX_MATCHES = 200;

export const grepInputSchema = z
  .object({
    pattern: z.string().min(1).describe("Regular expression to search for."),
    path: z
      .string()
      .min(1)
      .optional()
      .describe("File or directory to search. Defaults to the working directory."),
    glob: z
      .string()
      .min(1)
      .optional()
      .describe('Restrict the search to files matching this glob, e.g. "src/**/*.ts".'),
    caseSensitive: z
      .boolean()
      .optional()
      .describe("Whether matching is case-sensitive. Defaults to true."),
    includeIgnored: z
      .boolean()
      .optional()
      .describe(
        "Include files hidden by .gitignore and dependency/build directories (node_modules, dist, build, out, coverage, .cache, .next). Defaults to false. Set true only to inspect ignored, generated, or dependency files, ideally with a narrow `path`.",
      ),
  })
  .strict();

export type GrepInput = z.infer<typeof grepInputSchema>;

type SearchKind = "file" | "directory";

function truncateMatches(output: string): string {
  const lines = output
    .split(/\r?\n/)
    .filter((line) => line.length > 0)
    .map((line) => (line.startsWith("./") ? line.slice(2) : line));

  if (lines.length === 0) {
    return "No matches found.";
  }
  if (lines.length > GREP_MAX_MATCHES) {
    return `${lines.slice(0, GREP_MAX_MATCHES).join("\n")}\n\n[truncated at ${GREP_MAX_MATCHES} matches]`;
  }
  return lines.join("\n");
}

async function searchWithRipgrep(
  ripgrepPath: string,
  input: GrepInput,
  root: string,
  kind: SearchKind,
  signal: AbortSignal | undefined,
): Promise<string> {
  const args = [
    ripgrepPath,
    "--line-number",
    "--no-heading",
    "--color",
    "never",
    "--max-columns",
    "300",
    "--max-columns-preview",
    "--glob",
    "!*.pem",
    "--glob",
    "!id_*",
    "--glob",
    "!.ssh/**",
    "--glob",
    "!.aws/**",
    "--glob",
    "!.npmrc",
    "--glob",
    "!.netrc",
    "--glob",
    "!.env",
    "--glob",
    "!.env.*",
  ];
  if (input.includeIgnored === true) {
    args.push("--no-ignore", "--hidden", "--glob", "!.git/**", "--glob", "!**/.git/**");
  } else {
    for (const directory of COMMON_IGNORED_DIRECTORIES) {
      args.push("--glob", `!${directory}`);
    }
  }
  if (input.caseSensitive === false) {
    args.push("--ignore-case");
  }
  if (input.glob !== undefined) {
    args.push("--glob", input.glob);
  }
  args.push("--", input.pattern, kind === "directory" ? "." : root);

  const process = Bun.spawn({
    cmd: args,
    cwd: kind === "directory" ? root : undefined,
    stdout: "pipe",
    stderr: "pipe",
    signal,
  });

  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(process.stdout).text(),
    new Response(process.stderr).text(),
    process.exited,
  ]);

  if (exitCode === 1) {
    return "No matches found.";
  }
  if (exitCode !== 0) {
    const detail = stderr.trim();
    return `Error: ripgrep failed${detail.length > 0 ? `: ${detail}` : ""}`;
  }
  return truncateMatches(stdout);
}

async function searchWithFallback(
  input: GrepInput,
  root: string,
  kind: SearchKind,
  cwd: string,
  signal: AbortSignal | undefined,
): Promise<string> {
  let matcher: RegExp;
  try {
    matcher = new RegExp(input.pattern, input.caseSensitive === false ? "i" : "");
  } catch (error) {
    return `Error: invalid regular expression: ${error instanceof Error ? error.message : String(error)}`;
  }

  const includeIgnored = input.includeIgnored === true;
  const files: string[] = [];
  if (kind === "file") {
    files.push(root);
  } else {
    const glob = new Bun.Glob(input.glob ?? "**/*");
    const gitFiles = await listGitVisibleFiles(root, signal, includeIgnored);
    if (gitFiles !== null) {
      for (const entry of gitFiles) {
        assertNotAborted(signal);
        if (isVcsMetadata(entry) || (!includeIgnored && isCommonIgnored(entry))) {
          continue;
        }
        if (glob.match(entry)) {
          files.push(join(root, entry));
        }
      }
    } else {
      for await (const entry of glob.scan({ cwd: root, dot: includeIgnored, onlyFiles: true })) {
        assertNotAborted(signal);
        if (isVcsMetadata(entry) || (!includeIgnored && isCommonIgnored(entry))) {
          continue;
        }
        files.push(join(root, entry));
      }
    }
  }

  const results: string[] = [];
  for (const file of files) {
    assertNotAborted(signal);
    if (isSensitivePath(file)) {
      continue;
    }

    let buffer: Buffer;
    try {
      buffer = await readFile(file);
    } catch {
      continue;
    }
    if (buffer.includes(0)) {
      continue;
    }

    const lines = buffer.toString("utf8").split(/\r?\n/);
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index]!;
      if (!matcher.test(line)) {
        continue;
      }
      results.push(`${relativeDisplayPath(cwd, file)}:${index + 1}: ${line}`);
      if (results.length >= GREP_MAX_MATCHES) {
        return `${results.join("\n")}\n\n[truncated at ${GREP_MAX_MATCHES} matches]`;
      }
    }
  }

  return results.length > 0 ? results.join("\n") : "No matches found.";
}

export const grepTool: ToolDefinition = {
  name: "grep",
  description:
    "Search file contents with a regular expression. Uses ripgrep when available and skips binary and sensitive files. Returns path:line: text, capped at 200 matches.",
  inputSchema: grepInputSchema,
  readOnly: true,
  needsPermission: false,
  pathParams: ["path"],
  async execute(rawInput, context) {
    const input = grepInputSchema.parse(rawInput);
    const root = input.path ? resolveToolPath(context.cwd, input.path) : context.cwd;
    const info = await stat(root);
    const kind: SearchKind = info.isDirectory() ? "directory" : "file";

    assertNotAborted(context.signal);
    const ripgrepPath = Bun.which("rg");
    if (ripgrepPath !== null) {
      return searchWithRipgrep(ripgrepPath, input, root, kind, context.signal);
    }
    return searchWithFallback(input, root, kind, context.cwd, context.signal);
  },
};
