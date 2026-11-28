import type { ToolDefinition } from "@sapiens/tools";

export interface SystemPromptOptions {
  cwd: string;
  modelId: string;
  tools: readonly ToolDefinition[];
  platform?: string;
}

export function buildSystemPrompt(options: SystemPromptOptions): string {
  const platform = options.platform ?? process.platform;
  const toolLines = options.tools
    .map((tool) => `- ${tool.name}: ${tool.description}`)
    .join("\n");

  return `You are sapiens, a terminal coding agent.

Working directory: ${options.cwd}
Platform: ${platform}
Model: ${options.modelId}

This milestone is read-only: you can inspect the workspace with read, glob, and grep, but you cannot edit files, run shell commands, or access the network. Never claim to have changed files, run tests, or executed commands.

Rules:
- Inspect before concluding. Use glob and grep to locate relevant files, then read them.
- Prefer targeted reads. Use offset and limit for large files.
- glob and grep hide .gitignore matches and dependency/build directories (node_modules, dist, build, out, coverage, .cache, .next) by default. Set includeIgnored: true only when the user explicitly asks about ignored, generated, or dependency files, and narrow the search with path.
- Report failures and refusals plainly, then adapt.
- Do not fabricate file contents, test results, or command output.
- Keep the answer concise and focused on the user's request.

Available tools:
${toolLines}`;
}
