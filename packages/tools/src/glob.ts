import { z } from "zod";
import { isCommonIgnored, isVcsMetadata, listGitVisibleFiles } from "./ignore";
import { assertNotAborted, resolveToolPath } from "./paths";
import type { ToolDefinition } from "./types";

export const GLOB_MAX_RESULTS = 1000;

export const globInputSchema = z
  .object({
    pattern: z.string().min(1).describe('Glob pattern such as "src/**/*.ts" or "**/*.test.ts".'),
    path: z
      .string()
      .min(1)
      .optional()
      .describe("Directory to search. Defaults to the working directory."),
    includeIgnored: z
      .boolean()
      .optional()
      .describe(
        "Include files hidden by .gitignore and dependency/build directories (node_modules, dist, build, out, coverage, .cache, .next). Defaults to false. Set true only to inspect ignored, generated, or dependency files, ideally with a narrow `path`.",
      ),
  })
  .strict();

export type GlobInput = z.infer<typeof globInputSchema>;

export const globTool: ToolDefinition = {
  name: "glob",
  description:
    "Find files by glob pattern. Returns matching file paths relative to the search directory, sorted alphabetically. Output is capped at 1000 files.",
  inputSchema: globInputSchema,
  readOnly: true,
  needsPermission: false,
  pathParams: ["path"],
  async execute(rawInput, context) {
    const input = globInputSchema.parse(rawInput);
    const searchRoot = input.path ? resolveToolPath(context.cwd, input.path) : context.cwd;
    const matcher = new Bun.Glob(input.pattern);
    const includeIgnored = input.includeIgnored === true;
    const matches: string[] = [];

    const gitFiles = await listGitVisibleFiles(searchRoot, context.signal, includeIgnored);
    if (gitFiles !== null) {
      for (const entry of gitFiles) {
        assertNotAborted(context.signal);
        const normalized = entry.replaceAll("\\", "/");
        if (isVcsMetadata(normalized) || !matcher.match(normalized)) {
          continue;
        }
        if (!includeIgnored && isCommonIgnored(normalized)) {
          continue;
        }
        matches.push(normalized);
      }
    } else {
      for await (const entry of matcher.scan({ cwd: searchRoot, dot: true, onlyFiles: true })) {
        assertNotAborted(context.signal);
        const normalized = entry.replaceAll("\\", "/");
        if (isVcsMetadata(normalized)) {
          continue;
        }
        if (!includeIgnored && isCommonIgnored(normalized)) {
          continue;
        }
        matches.push(normalized);
      }
    }

    if (matches.length === 0) {
      return "No files matched.";
    }

    matches.sort();
    if (matches.length > GLOB_MAX_RESULTS) {
      const shown = matches.slice(0, GLOB_MAX_RESULTS);
      return `${shown.join("\n")}\n\n[truncated at ${GLOB_MAX_RESULTS} files]`;
    }
    return matches.join("\n");
  },
};
