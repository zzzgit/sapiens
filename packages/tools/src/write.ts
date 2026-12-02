import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { z } from "zod";
import { withFileLock } from "./file-lock";
import { assertNotAborted, relativeDisplayPath, resolveToolPath } from "./paths";
import type { ToolDefinition } from "./types";

export const writeInputSchema = z
  .object({
    path: z
      .string()
      .min(1)
      .describe("File path to write, relative to the working directory or absolute."),
    content: z.string().describe("Full file contents to write."),
  })
  .strict();

export type WriteInput = z.infer<typeof writeInputSchema>;

export const writeTool: ToolDefinition = {
  name: "write",
  description:
    "Create or overwrite a file with the given contents. Creates parent directories as needed. Prefer edit for changes to existing files.",
  inputSchema: writeInputSchema,
  readOnly: false,
  needsPermission: true,
  pathParams: ["path"],
  async execute(rawInput, context) {
    const input = writeInputSchema.parse(rawInput);
    const absolutePath = resolveToolPath(context.cwd, input.path);

    return withFileLock(absolutePath, async () => {
      assertNotAborted(context.signal);
      await mkdir(dirname(absolutePath), { recursive: true });
      await writeFile(absolutePath, input.content, "utf8");

      const bytes = Buffer.byteLength(input.content, "utf8");
      return `Wrote ${relativeDisplayPath(context.cwd, absolutePath)} (${bytes} bytes).`;
    });
  },
};
