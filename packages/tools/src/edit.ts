import { readFile, writeFile } from "node:fs/promises";
import { z } from "zod";
import { withFileLock } from "./file-lock";
import { assertNotAborted, relativeDisplayPath, resolveToolPath } from "./paths";
import type { ToolDefinition } from "./types";

export const editInputSchema = z
  .object({
    path: z
      .string()
      .min(1)
      .describe("File path to edit, relative to the working directory or absolute."),
    oldString: z.string().min(1).describe("Exact text to replace. Must match verbatim."),
    newString: z.string().describe("Replacement text."),
    replaceAll: z
      .boolean()
      .optional()
      .describe("Replace every occurrence. Defaults to false and requires a unique match."),
  })
  .strict();

export type EditInput = z.infer<typeof editInputSchema>;

function countOccurrences(haystack: string, needle: string): number {
  let count = 0;
  let index = haystack.indexOf(needle);
  while (index !== -1) {
    count += 1;
    index = haystack.indexOf(needle, index + needle.length);
  }
  return count;
}

export const editTool: ToolDefinition = {
  name: "edit",
  description:
    "Replace an exact string in an existing file. By default oldString must occur exactly once; set replaceAll to replace every occurrence. Read the file first.",
  inputSchema: editInputSchema,
  readOnly: false,
  needsPermission: true,
  pathParams: ["path"],
  async execute(rawInput, context) {
    const input = editInputSchema.parse(rawInput);
    const absolutePath = resolveToolPath(context.cwd, input.path);
    const display = relativeDisplayPath(context.cwd, absolutePath);

    return withFileLock(absolutePath, async () => {
      assertNotAborted(context.signal);
      const buffer = await readFile(absolutePath);
      if (buffer.includes(0)) {
        return `Error: "${display}" appears to be a binary file.`;
      }

      const text = buffer.toString("utf8");
      const count = countOccurrences(text, input.oldString);
      if (count === 0) {
        return `Error: oldString was not found in "${display}".`;
      }
      if (count > 1 && input.replaceAll !== true) {
        return `Error: oldString appears ${count} times in "${display}". Provide more context or set replaceAll: true.`;
      }

      const updated =
        input.replaceAll === true
          ? text.split(input.oldString).join(input.newString)
          : text.replace(input.oldString, input.newString);

      assertNotAborted(context.signal);
      await writeFile(absolutePath, updated, "utf8");

      const replaced = input.replaceAll === true ? count : 1;
      return `Edited ${display}: replaced ${replaced} occurrence${replaced === 1 ? "" : "s"}.`;
    });
  },
};
