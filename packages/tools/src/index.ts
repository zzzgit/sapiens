export {
  bashInputSchema,
  bashTool,
  BASH_DEFAULT_TIMEOUT_MS,
  BASH_MAX_OUTPUT_CHARS,
  BASH_MAX_TIMEOUT_MS,
  type BashInput,
} from "./bash";
export { editInputSchema, editTool, type EditInput } from "./edit";
export { globInputSchema, globTool, GLOB_MAX_RESULTS, type GlobInput } from "./glob";
export { grepInputSchema, grepTool, GREP_MAX_MATCHES, type GrepInput } from "./grep";
export {
  COMMON_IGNORED_DIRECTORIES,
  isCommonIgnored,
  isVcsMetadata,
  listGitVisibleFiles,
  VCS_METADATA_DIRECTORIES,
} from "./ignore";
export {
  assertNotAborted,
  isSensitivePath,
  relativeDisplayPath,
  resolveToolPath,
} from "./paths";
export {
  buildBubblewrapArgs,
  buildSeatbeltProfile,
  createSandbox,
  describeSandbox,
  SANDBOX_MODES,
  type CreateSandboxOptions,
  type Sandbox,
  type SandboxBackend,
  type SandboxCommand,
  type SandboxMode,
  type SeatbeltProfileOptions,
} from "./sandbox";
export { readInputSchema, readTool, READ_MAX_LINES, type ReadInput } from "./read";
export {
  formatTodoList,
  todoInputSchema,
  todoTool,
  TODO_STATUSES,
  type TodoInput,
} from "./todo";
export {
  createToolRegistry,
  type ToolContext,
  type ToolDefinition,
  type ToolRegistry,
} from "./types";
export {
  fetchWebContent,
  htmlToMarkdown,
  htmlToPlainText,
  isBlockedAddress,
  isBlockedHostname,
  parseWebUrl,
  webfetchInputSchema,
  webfetchTool,
  WEBFETCH_MAX_BYTES,
  WEBFETCH_MAX_CHARS,
  WEBFETCH_MAX_REDIRECTS,
  WEBFETCH_TIMEOUT_MS,
  type WebfetchDependencies,
  type WebfetchInput,
} from "./webfetch";
export { writeInputSchema, writeTool, type WriteInput } from "./write";

import { bashTool } from "./bash";
import { editTool } from "./edit";
import { globTool } from "./glob";
import { grepTool } from "./grep";
import { readTool } from "./read";
import { todoTool } from "./todo";
import type { ToolDefinition } from "./types";
import { webfetchTool } from "./webfetch";
import { writeTool } from "./write";

export const READ_ONLY_TOOLS: readonly ToolDefinition[] = [readTool, globTool, grepTool];
export const ACT_TOOLS: readonly ToolDefinition[] = [editTool, writeTool, bashTool];
export const CONTEXT_TOOLS: readonly ToolDefinition[] = [webfetchTool, todoTool];
export const ALL_TOOLS: readonly ToolDefinition[] = [
  ...READ_ONLY_TOOLS,
  ...ACT_TOOLS,
  ...CONTEXT_TOOLS,
];

export function selectTools(toggles: Record<string, boolean> = {}): readonly ToolDefinition[] {
  return ALL_TOOLS.filter((tool) => toggles[tool.name] !== false);
}
