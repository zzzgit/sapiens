import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  collectInstructionFiles,
  loadProjectInstructions,
  MAX_INSTRUCTIONS_CHARS,
} from "../src/index";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "sapiens-instructions-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("loadProjectInstructions", () => {
  test("returns undefined when there is no AGENTS.md", () => {
    const cwd = makeTempDir();
    expect(loadProjectInstructions(cwd)).toBeUndefined();
    expect(collectInstructionFiles(cwd)).toEqual([]);
  });

  test("loads AGENTS.md from the working directory", () => {
    const cwd = makeTempDir();
    writeFileSync(join(cwd, "AGENTS.md"), "Use tabs.\n", "utf8");
    const instructions = loadProjectInstructions(cwd);
    expect(instructions).toContain("Use tabs.");
    expect(instructions).toContain("AGENTS.md");
  });

  test("reads ancestors up to the git root, root first, and stops there", () => {
    const base = makeTempDir();
    const repository = join(base, "repository");
    mkdirSync(join(repository, ".git"), { recursive: true });
    const cwd = join(repository, "packages", "app");
    mkdirSync(cwd, { recursive: true });
    writeFileSync(join(base, "AGENTS.md"), "outside the repo", "utf8");
    writeFileSync(join(repository, "AGENTS.md"), "root rules", "utf8");
    writeFileSync(join(cwd, "AGENTS.md"), "app rules", "utf8");

    const files = collectInstructionFiles(cwd);
    expect(files).toEqual([
      join(repository, "AGENTS.md"),
      join(cwd, "AGENTS.md"),
    ]);

    const instructions = loadProjectInstructions(cwd)!;
    expect(instructions).not.toContain("outside the repo");
    expect(instructions.indexOf("root rules")).toBeLessThan(
      instructions.indexOf("app rules"),
    );
  });

  test("caps the combined instructions", () => {
    const cwd = makeTempDir();
    writeFileSync(join(cwd, "AGENTS.md"), "x".repeat(MAX_INSTRUCTIONS_CHARS + 500), "utf8");
    const instructions = loadProjectInstructions(cwd)!;
    expect(instructions.length).toBeLessThanOrEqual(MAX_INSTRUCTIONS_CHARS);
  });
});
