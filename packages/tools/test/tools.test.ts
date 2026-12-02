import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  bashTool,
  editTool,
  fetchWebContent,
  globTool,
  grepTool,
  htmlToMarkdown,
  htmlToPlainText,
  isBlockedAddress,
  isBlockedHostname,
  parseWebUrl,
  readTool,
  todoTool,
  webfetchTool,
  writeTool,
} from "../src/index";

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

  test("reads sensitive files when permitted and refuses binary files", async () => {
    const cwd = makeTempDir();
    writeFile(cwd, ".env", "SECRET=1");
    writeFile(cwd, "id_rsa", "key");
    writeFile(cwd, "image.bin", Buffer.from([0x61, 0x00, 0x62]));

    expect(await readTool.execute({ path: ".env" }, { cwd })).toContain("SECRET=1");
    expect(await readTool.execute({ path: "id_rsa" }, { cwd })).toContain("key");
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

  test("serializes concurrent writes to the same path", async () => {
    const cwd = makeTempDir();
    const writes = ["one", "two", "three"].map((content) =>
      writeTool.execute({ path: "notes.txt", content }, { cwd }),
    );
    await Promise.all(writes);
    expect(await readTool.execute({ path: "notes.txt" }, { cwd })).toBe("1| three");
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

  test("does not lose concurrent edits to the same file", async () => {
    const cwd = makeTempDir();
    writeFile(cwd, "app.ts", "const a = 1;\nconst b = 2;\nconst c = 3;\n");

    await Promise.all([
      editTool.execute({ path: "app.ts", oldString: "const a = 1;", newString: "const a = 10;" }, { cwd }),
      editTool.execute({ path: "app.ts", oldString: "const b = 2;", newString: "const b = 20;" }, { cwd }),
      editTool.execute({ path: "app.ts", oldString: "const c = 3;", newString: "const c = 30;" }, { cwd }),
    ]);

    expect(await readTool.execute({ path: "app.ts" }, { cwd })).toBe(
      "1| const a = 10;\n2| const b = 20;\n3| const c = 30;",
    );
  });
});

describe("bash tool", () => {
  test("runs commands and reports the exit code", async () => {
    const cwd = makeTempDir();
    const output = await bashTool.execute(
      { command: "printf hello", description: "Prints hello" },
      { cwd },
    );
    expect(output).toBe("hello\n\n[exit 0]");

    const failure = await bashTool.execute(
      { command: "printf nope >&2; exit 3", description: "Prints to stderr and fails" },
      { cwd },
    );
    expect(failure).toContain("nope");
    expect(failure).toContain("[exit 3]");
  });

  test("runs in the workspace and creates files", async () => {
    const cwd = makeTempDir();
    await bashTool.execute(
      { command: "printf contents > generated.txt", description: "Writes a file" },
      { cwd },
    );
    expect(await readTool.execute({ path: "generated.txt" }, { cwd })).toBe("1| contents");
  });

  test("times out long-running commands", async () => {
    const cwd = makeTempDir();
    await expect(
      bashTool.execute({ command: "sleep 5", description: "Waits", timeoutMs: 50 }, { cwd }),
    ).rejects.toThrow(/timed out/);
  });
});

describe("todo tool", () => {
  test("renders the complete task list with status counts", async () => {
    const output = await todoTool.execute(
      {
        todos: [
          { content: "Inspect the parser", status: "completed" },
          { content: "Add compaction", status: "in_progress" },
          { content: "Run tests", status: "pending" },
        ],
      },
      { cwd: makeTempDir() },
    );

    expect(output).toContain("[x] Inspect the parser");
    expect(output).toContain("[~] Add compaction");
    expect(output).toContain("[ ] Run tests");
    expect(output).toContain("1 pending · 1 in progress · 1 completed");
  });

  test("handles empty lists and rejects malformed tasks", async () => {
    expect(await todoTool.execute({ todos: [] }, { cwd: makeTempDir() })).toBe("No tasks.");
    await expect(
      todoTool.execute({ todos: [{ content: "", status: "pending" }] }, { cwd: makeTempDir() }),
    ).rejects.toThrow();
  });
});

describe("webfetch tool", () => {
  test("blocks loopback, private, link-local, and reserved addresses", () => {
    for (const address of [
      "127.0.0.1",
      "10.1.2.3",
      "172.16.0.1",
      "192.168.1.1",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "::1",
      "0:0:0:0:0:0:0:1",
      "fe80::1",
      "fd00::1",
      "::ffff:127.0.0.1",
    ]) {
      expect(isBlockedAddress(address)).toBe(true);
    }
    expect(isBlockedAddress("93.184.216.34")).toBe(false);
    expect(isBlockedAddress("2606:4700:4700::1111")).toBe(false);
  });

  test("blocks local hostnames and rejects unsafe URLs", () => {
    expect(isBlockedHostname("localhost")).toBe(true);
    expect(isBlockedHostname("api.localhost")).toBe(true);
    expect(isBlockedHostname("printer.local")).toBe(true);
    expect(isBlockedHostname("example.com")).toBe(false);

    expect(parseWebUrl("https://example.com/a").toString()).toBe("https://example.com/a");
    expect(() => parseWebUrl("file:///etc/passwd")).toThrow(/scheme/);
    expect(() => parseWebUrl("https://user:pass@example.com")).toThrow(/credentials/);
    expect(() => parseWebUrl("not a url")).toThrow(/Invalid URL/);
  });

  test("converts HTML to markdown and plain text", () => {
    const html =
      "<h1>Title</h1><p>Hello <strong>world</strong> and <a href=\"https://example.com\">link</a>.</p><script>alert(1)</script><ul><li>one</li><li>two</li></ul>";

    const markdown = htmlToMarkdown(html);
    expect(markdown).toContain("# Title");
    expect(markdown).toContain("**world**");
    expect(markdown).toContain("[link](https://example.com)");
    expect(markdown).toContain("- one");
    expect(markdown).not.toContain("alert(1)");

    const text = htmlToPlainText(html);
    expect(text).toContain("Title");
    expect(text).toContain("Hello world");
    expect(text).not.toContain("<h1>");
    expect(text).not.toContain("alert(1)");
  });

  test("refuses local hosts before making a network request", async () => {
    const output = await webfetchTool.execute({ url: "http://127.0.0.1:8080/" }, { cwd: makeTempDir() }).catch(
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    );
    expect(output).toContain("private or reserved");
  });

  test("fetches HTML through the injected transport and labels it untrusted", async () => {
    const requests: string[] = [];
    const output = await fetchWebContent("https://example.com/page", {
      dependencies: {
        fetch: (async (input: string | URL | Request) => {
          requests.push(String(input));
          return new Response("<h1>Docs</h1><p>Hello <b>web</b>.</p>", {
            headers: { "content-type": "text/html; charset=utf-8" },
          });
        }) as typeof fetch,
        lookup: async () => [{ address: "93.184.216.34", family: 4 }],
      },
    });

    expect(requests).toEqual(["https://example.com/page"]);
    expect(output).toContain('<webfetch url="https://example.com/page">');
    expect(output).toContain("untrusted data");
    expect(output).toContain("# Docs");
    expect(output).toContain("**web**");
  });

  test("caps large responses and reports truncation", async () => {
    const output = await fetchWebContent("https://example.com/big", {
      dependencies: {
        fetch: (async () =>
          new Response("x".repeat(2_100_000), {
            headers: { "content-type": "text/plain" },
          })) as unknown as typeof fetch,
        lookup: async () => [{ address: "93.184.216.34", family: 4 }],
      },
    });

    expect(output).toContain("The response was truncated.");
    expect(output.length).toBeLessThan(2_100_000);
  });

  test("re-checks redirects and blocks private targets", async () => {
    const output = await fetchWebContent("https://example.com/redirect", {
      dependencies: {
        fetch: (async () =>
          new Response(null, {
            status: 302,
            headers: { location: "http://127.0.0.1/admin" },
          })) as unknown as typeof fetch,
        lookup: async () => [{ address: "93.184.216.34", family: 4 }],
      },
    }).catch((error: unknown) => (error instanceof Error ? error.message : String(error)));

    expect(output).toContain("private or reserved");
  });

  test("blocks hostnames that resolve to private addresses", async () => {
    const output = await fetchWebContent("https://intranet.example/", {
      dependencies: {
        fetch: (async () => new Response("should not run")) as unknown as typeof fetch,
        lookup: async () => [{ address: "10.0.0.5", family: 4 }],
      },
    }).catch((error: unknown) => (error instanceof Error ? error.message : String(error)));

    expect(output).toContain("resolves to private or reserved");
  });

  test("refuses localhost hostnames before resolving", async () => {
    const output = await webfetchTool
      .execute({ url: "http://localhost:8080/" }, { cwd: makeTempDir() })
      .catch((error: unknown) => (error instanceof Error ? error.message : String(error)));
    expect(output).toContain("local or private host");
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
