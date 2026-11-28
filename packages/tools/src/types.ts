import type { z } from "zod";
import type { Sandbox } from "./sandbox";

export interface ToolContext {
  cwd: string;
  signal?: AbortSignal;
  sandbox?: Sandbox;
}

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: z.ZodType;
  readOnly: boolean;
  needsPermission: boolean;
  pathParams: readonly string[];
  execute(input: unknown, context: ToolContext): Promise<string>;
}

export type ToolRegistry = ReadonlyMap<string, ToolDefinition>;

export function createToolRegistry(tools: readonly ToolDefinition[]): ToolRegistry {
  return new Map(tools.map((tool) => [tool.name, tool]));
}
