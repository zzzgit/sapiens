import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

export const INSTRUCTIONS_FILENAME = "AGENTS.md";
export const MAX_INSTRUCTIONS_CHARS = 32_000;

function findInstructionsRoot(cwd: string): string {
  let directory = resolve(cwd);
  for (;;) {
    if (existsSync(join(directory, ".git"))) {
      return directory;
    }
    const parent = dirname(directory);
    if (parent === directory) {
      return resolve(cwd);
    }
    directory = parent;
  }
}

export function collectInstructionFiles(cwd: string): string[] {
  const root = findInstructionsRoot(cwd);
  const found: string[] = [];
  let directory = resolve(cwd);
  for (;;) {
    const candidate = join(directory, INSTRUCTIONS_FILENAME);
    if (existsSync(candidate)) {
      found.push(candidate);
    }
    if (directory === root) {
      break;
    }
    const parent = dirname(directory);
    if (parent === directory) {
      break;
    }
    directory = parent;
  }
  return found.reverse();
}

export function loadProjectInstructions(cwd: string): string | undefined {
  const base = resolve(cwd);
  const sections: string[] = [];
  let total = 0;

  for (const file of collectInstructionFiles(cwd)) {
    let contents: string;
    try {
      contents = readFileSync(file, "utf8").trim();
    } catch {
      continue;
    }
    if (contents.length === 0) {
      continue;
    }

    const label = relative(base, file) || INSTRUCTIONS_FILENAME;
    const block = `# ${label}\n${contents}`;
    const remaining = MAX_INSTRUCTIONS_CHARS - total;
    if (block.length > remaining) {
      if (remaining > 0) {
        sections.push(block.slice(0, remaining));
      }
      break;
    }
    sections.push(block);
    total += block.length;
  }

  return sections.length > 0 ? sections.join("\n\n") : undefined;
}
