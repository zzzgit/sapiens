import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bashTool, editTool, globTool, grepTool, readTool, writeTool } from "../src/index";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "sapiens-tools-"));
  tempDirs.push(dir);
  return dir;
}

function writeFile(root: string, relativePath: string, contents: string | Buffer): void {
  const absolutePath = join(root, relativePath);
  mkdirSync(join(absolutePath, ".."), { recursive: true });
  writeFileSync(absolutePath, contents);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("read tool", () => {
  test("returns line-numbered content", async () => {
    const cwd = makeTempDir();
    writeFile(cwd, "notes.txt", "alpha\nbeta\ngamma\n");

    const output = await readTool.execute({ path: "notes.txt" }, { cwd });
    expect(output).toBe("1| alpha\n2| beta\n3| gamma");
  });

  test("supports offset and limit and reports truncation", async () => {
    const cwd = makeTempDir();
    writeFile(cwd, "notes.txt", "one\ntwo\nthree\nfour\n");

    const output = await readTool.execute({ path: "notes.txt", offset: 2, limit: 2 }, { cwd });
    expect(output).toContain("2| two");
    expect(output).toContain("3| three");
    expect(output).toContain("use offset=4");
    expect(output).not.toContain("1| one");
  });

  test("handles empty files and out-of-range offsets", async () => {
    const cwd = makeTempDir();
    writeFile(cwd, "empty.txt", "");
    writeFile(cwd, "notes.txt", "only\n");

    expect(await readTool.execute({ path: "empty.txt" }, { cwd })).toBe("(empty file)");
    expect(await readTool.execute({ path: "notes.txt", offset: 5 }, { cwd })).toContain(
      "beyond the end of the file",
    );
  });

  test("refuses sensitive files and binary files", async () => {
    const cwd = makeTempDir();
    writeFile(cwd, ".env", "SECRET=1");
    writeFile(cwd, "id_rsa", "key");
    writeFile(cwd, "image.bin", Buffer.from([0x61, 0x00, 0x62]));

    expect(await readTool.execute({ path: ".env" }, { cwd })).toContain("sensitive path");
    expect(await readTool.execute({ path: "id_rsa" }, { cwd })).toContain("sensitive path");
    expect(await readTool.execute({ path: "image.bin" }, { cwd })).toContain("binary file");
  });

  test("rejects missing files", async () => {
    const cwd = makeTempDir();
    await expect(readTool.execute({ path: "missing.txt" }, { cwd })).rejects.toThrow();
  });
});

describe("write tool", () => {
  test("creates files and parent directories", async () => {
    const cwd = makeTempDir();
    const output = await writeTool.execute(
      { path: "src/nested/app.ts", content: "export const x = 1;\n" },
      { cwd },
    );
    expect(output).toBe("Wrote src/nested/app.ts (20 bytes).");
    expect(await readTool.execute({ path: "src/nested/app.ts" }, { cwd })).toBe(
      "1| export const x = 1;",
    );
  });

  test("overwrites existing files", async () => {
    const cwd = makeTempDir();
    writeFile(cwd, "notes.txt", "old\n");
    await writeTool.execute({ path: "notes.txt", content: "new\n" }, { cwd });
    expect(await readTool.execute({ path: "notes.txt" }, { cwd })).toBe("1| new");
  });
});

describe("edit tool", () => {
  test("replaces a unique string", async () => {
    const cwd = makeTempDir();
    writeFile(cwd, "app.ts", "const value = 1;\nconst other = 2;\n");

    const output = await editTool.execute(
      { path: "app.ts", oldString: "const value = 1;", newString: "const value = 42;" },
      { cwd },
    );

    expect(output).toBe("Edited app.ts: replaced 1 occurrence.");
    expect(await readTool.execute({ path: "app.ts" }, { cwd })).toContain("const value = 42;");
  });

  test("requires a unique match unless replaceAll is set", async () => {
    const cwd = makeTempDir();
    writeFile(cwd, "app.ts", "a\na\n");

    expect(await editTool.execute({ path: "app.ts", oldString: "a", newString: "b" }, { cwd })).toContain(
      "appears 2 times",
    );

    const output = await editTool.execute(
      { path: "app.ts", oldString: "a", newString: "b", replaceAll: true },
      { cwd },
    );
    expect(output).toBe("Edited app.ts: replaced 2 occurrences.");
    expect(await readTool.execute({ path: "app.ts" }, { cwd })).toBe("1| b\n2| b");
  });

  test("reports missing strings", async () => {
    const cwd = makeTempDir();
    writeFile(cwd, "app.ts", "alpha\n");
    const output = await editTool.execute(
      { path: "app.ts", oldString: "missing", newString: "x" },
      { cwd },
    );
    expect(output).toContain("oldString was not found");
  });
});

describe("bash tool", () => {
  test("runs commands and reports the exit code", async () => {
    const cwd = makeTempDir();
    const output = await bashTool.execute({ command: "printf hello" }, { cwd });
    expect(output).toBe("hello\n\n[exit 0]");

    const failure = await bashTool.execute({ command: "printf nope >&2; exit 3" }, { cwd });
    expect(failure).toContain("nope");
    expect(failure).toContain("[exit 3]");
  });

  test("runs in the workspace and creates files", async () => {
    const cwd = makeTempDir();
    await bashTool.execute({ command: "printf contents > generated.txt" }, { cwd });
    expect(await readTool.execute({ path: "generated.txt" }, { cwd })).toBe("1| contents");
  });

  test("times out long-running commands", async () => {
    const cwd = makeTempDir();
    await expect(
      bashTool.execute({ command: "sleep 5", timeoutMs: 50 }, { cwd }),
    ).rejects.toThrow(/timed out/);
  });
});

describe("glob tool", () => {
  test("finds files by pattern, sorted and relative", async () => {
    const cwd = makeTempDir();
    writeFile(cwd, "src/b.ts", "");
    writeFile(cwd, "src/a.ts", "");
    writeFile(cwd, "README.md", "");

    const output = await globTool.execute({ pattern: "**/*.ts" }, { cwd });
    expect(output).toBe("src/a.ts\nsrc/b.ts");
  });

  test("supports a search directory", async () => {
    const cwd = makeTempDir();
    writeFile(cwd, "src/a.ts", "");
    writeFile(cwd, "docs/b.ts", "");

    const output = await globTool.execute({ pattern: "*.ts", path: "docs" }, { cwd });
    expect(output).toBe("b.ts");
  });

  test("reports no matches", async () => {
    const cwd = makeTempDir();
    expect(await globTool.execute({ pattern: "**/*.rs" }, { cwd })).toBe("No files matched.");
  });

  test("excludes node_modules and other common ignored directories", async () => {
    const cwd = makeTempDir();
    writeFile(cwd, "node_modules/pkg/index.ts", "");
    writeFile(cwd, "dist/output.ts", "");
    writeFile(cwd, "coverage/report.ts", "");
    writeFile(cwd, "src/app.ts", "");

    const output = await globTool.execute({ pattern: "**/*.ts" }, { cwd });
    expect(output).toBe("src/app.ts");
  });

  test("honors .gitignore, including negation, inside a git repo", async () => {
    if (Bun.which("git") === null) {
      return;
    }
    const cwd = makeTempDir();
    execFileSync("git", ["init", "-q"], { cwd });
    writeFile(cwd, ".gitignore", "*.log\n!keep.log\n");
    writeFile(cwd, "src/debug.log", "");
    writeFile(cwd, "src/keep.log", "");

    const output = await globTool.execute({ pattern: "**/*.log" }, { cwd });
    expect(output).toBe("src/keep.log");
  });

  test("includes ignored directories only when includeIgnored is set", async () => {
    const cwd = makeTempDir();
    writeFile(cwd, "node_modules/pkg/index.ts", "");
    writeFile(cwd, ".git/secret.ts", "");
    writeFile(cwd, "src/app.ts", "");

    expect(await globTool.execute({ pattern: "**/*.ts" }, { cwd })).toBe("src/app.ts");

    const all = await globTool.execute({ pattern: "**/*.ts", includeIgnored: true }, { cwd });
    expect(all).toBe("node_modules/pkg/index.ts\nsrc/app.ts");
  });
});

describe("grep tool", () => {
  test("searches files and honors glob filters", async () => {
    const cwd = makeTempDir();
    writeFile(cwd, "src/a.ts", "const alpha = 1;\nconst beta = 2;\n");
    writeFile(cwd, "src/b.ts", "alpha\n");
    writeFile(cwd, "docs/c.md", "alpha\n");

    const output = await grepTool.execute({ pattern: "alpha", glob: "**/*.ts" }, { cwd });
    expect(output).toContain("src/a.ts:1:");
    expect(output).toContain("src/b.ts:1:");
    expect(output).not.toContain("docs/c.md");
  });

  test("supports case-insensitive search and single-file paths", async () => {
    const cwd = makeTempDir();
    writeFile(cwd, "src/a.ts", "ALPHA\nbeta\n");

    const output = await grepTool.execute(
      { pattern: "alpha", path: "src/a.ts", caseSensitive: false },
      { cwd },
    );
    expect(output).toContain("src/a.ts:1: ALPHA");
  });

  test("reports no matches and invalid regexes", async () => {
    const cwd = makeTempDir();
    writeFile(cwd, "src/a.ts", "hello\n");

    expect(await grepTool.execute({ pattern: "missing" }, { cwd })).toBe("No matches found.");
    expect(await grepTool.execute({ pattern: "[" }, { cwd })).toContain("invalid regular expression");
  });

  test("skips sensitive files", async () => {
    const cwd = makeTempDir();
    writeFile(cwd, "secret.pem", "TOKEN=alpha\n");
    writeFile(cwd, "notes.txt", "alpha\n");

    const output = await grepTool.execute({ pattern: "alpha", glob: "**/*" }, { cwd });
    expect(output).toContain("notes.txt:1:");
    expect(output).not.toContain("secret.pem");
  });

  test("skips node_modules and other ignored directories", async () => {
    const cwd = makeTempDir();
    writeFile(cwd, "node_modules/pkg/a.ts", "alpha\n");
    writeFile(cwd, "dist/b.ts", "alpha\n");
    writeFile(cwd, "src/c.ts", "alpha\n");

    const output = await grepTool.execute({ pattern: "alpha", glob: "**/*.ts" }, { cwd });
    expect(output).toContain("src/c.ts:1:");
    expect(output).not.toContain("node_modules");
    expect(output).not.toContain("dist/");
  });

  test("includes ignored directories only when includeIgnored is set", async () => {
    const cwd = makeTempDir();
    writeFile(cwd, "node_modules/pkg/a.ts", "alpha\n");
    writeFile(cwd, ".git/secret.ts", "alpha\n");
    writeFile(cwd, "src/c.ts", "alpha\n");

    const hidden = await grepTool.execute({ pattern: "alpha", glob: "**/*.ts" }, { cwd });
    expect(hidden).toContain("src/c.ts:1:");
    expect(hidden).not.toContain("node_modules");
    expect(hidden).not.toContain(".git");

    const all = await grepTool.execute(
      { pattern: "alpha", glob: "**/*.ts", includeIgnored: true },
      { cwd },
    );
    expect(all).toContain("node_modules/pkg/a.ts:1:");
    expect(all).toContain("src/c.ts:1:");
    expect(all).not.toContain(".git");
  });
});
