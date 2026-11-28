import { readFile } from "node:fs/promises";
import { z } from "zod";
import { assertNotAborted, isSensitivePath, resolveToolPath } from "./paths";
import type { ToolDefinition } from "./types";

export const READ_MAX_LINES = 2000;

export const readInputSchema = z
  .object({
    path: z
      .string()
      .min(1)
      .describe("File path to read, relative to the working directory or absolute."),
    offset: z
      .number()
      .int()
      .positive()
      .optional()
      .describe("1-based line number to start reading from."),
    limit: z
      .number()
      .int()
      .positive()
      .max(READ_MAX_LINES)
      .optional()
      .describe(`Maximum number of lines to read (default and max ${READ_MAX_LINES}).`),
  })
  .strict();

export type ReadInput = z.infer<typeof readInputSchema>;

export const readTool: ToolDefinition = {
  name: "read",
  description:
    "Read a text file and return its contents with line numbers. Use offset and limit for large files; output is capped at 2000 lines. Sensitive files such as .env and private keys are refused.",
  inputSchema: readInputSchema,
  readOnly: true,
  needsPermission: false,
  pathParams: ["path"],
  async execute(rawInput, context) {
    const input = readInputSchema.parse(rawInput);
    const absolutePath = resolveToolPath(context.cwd, input.path);

    if (isSensitivePath(absolutePath)) {
      return `Error: refused to read sensitive path "${input.path}".`;
    }

    assertNotAborted(context.signal);
    const buffer = await readFile(absolutePath);
    if (buffer.includes(0)) {
      return `Error: "${input.path}" appears to be a binary file.`;
    }

    const text = buffer.toString("utf8");
    const lines = text.split(/\r?\n/);
    if (lines.length > 0 && lines[lines.length - 1] === "") {
      lines.pop();
    }
    const totalLines = lines.length;
    const startIndex = (input.offset ?? 1) - 1;
    if (totalLines === 0) {
      return "(empty file)";
    }
    if (startIndex >= totalLines) {
      return `Error: offset ${input.offset} is beyond the end of the file (${totalLines} lines).`;
    }

    const lineLimit = input.limit ?? READ_MAX_LINES;
    const selected = lines.slice(startIndex, startIndex + lineLimit);
    const lineNumberWidth = String(startIndex + selected.length).length;
    const body = selected
      .map((line, index) => `${String(startIndex + index + 1).padStart(lineNumberWidth)}| ${line}`)
      .join("\n");

    const endIndex = startIndex + selected.length;
    if (endIndex < totalLines) {
      return `${body}\n\n[truncated: showing lines ${startIndex + 1}-${endIndex} of ${totalLines}; use offset=${endIndex + 1} to continue]`;
    }
    return body;
  },
};
