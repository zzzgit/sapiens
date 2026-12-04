import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import {
  bashTool,
  buildBubblewrapArgs,
  buildSeatbeltProfile,
  createSandbox,
  describeSandbox,
  type Sandbox,
  type SandboxCommand,
} from "../src/index";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "sapiens-sandbox-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("buildSeatbeltProfile", () => {
  test("denies writes except workspace, temp, and device sinks", () => {
    const profile = buildSeatbeltProfile({
      workspace: "/work/project",
      tempDir: "/var/folders/example/T",
    });

    expect(profile).toContain("(version 1)");
    expect(profile).toContain("(allow default)");
    expect(profile).toContain("(deny file-write*)");
    expect(profile).toContain('(allow file-write* (subpath "/work/project"))');
    expect(profile).toContain('(allow file-write* (subpath "/var/folders/example/T"))');
    expect(profile).toContain('(allow file-write* (literal "/dev/null"))');
    expect(profile).toContain('(allow file-write* (subpath "/dev/fd"))');
    expect(profile).not.toContain("(deny network*)");
  });

  test("denies network only when requested", () => {
    const profile = buildSeatbeltProfile({
      workspace: "/work/project",
      tempDir: "/var/folders/example/T",
      network: false,
    });
    expect(profile).toContain("(deny network*)");
  });

  test("escapes quotes and backslashes in paths", () => {
    const profile = buildSeatbeltProfile({
      workspace: '/work/"quoted"\\path',
      tempDir: "/var/folders/example/T",
    });
    expect(profile).toContain('(subpath "/work/\\"quoted\\"\\\\path")');
  });
});

describe("buildBubblewrapArgs", () => {
  test("binds the workspace writable over a read-only root", () => {
    const args = buildBubblewrapArgs({
      bwrap: "/usr/bin/bwrap",
      workspace: "/work/project",
      network: false,
    });

    expect(args.slice(0, 5)).toEqual([
      "/usr/bin/bwrap",
      "--die-with-parent",
      "--ro-bind",
      "/",
      "/",
    ]);
    expect(args).toContain("--bind");
    expect(args).toContain("/work/project");
    expect(args).toContain("--unshare-net");
  });

  test("shares the network by default", () => {
    const args = buildBubblewrapArgs({ bwrap: "bwrap", workspace: "/work" });
    expect(args).not.toContain("--unshare-net");
  });
});

describe("createSandbox", () => {
  test("is inert when the mode is off", () => {
    const sandbox = createSandbox({ workspace: makeTempDir(), mode: "off" });
    const command: SandboxCommand = { cmd: ["/bin/echo", "hi"], cwd: "/tmp" };

    expect(sandbox.backend).toBe("none");
    expect(sandbox.active).toBe(false);
    expect(sandbox.wrap(command)).toBe(command);
    expect(describeSandbox(sandbox)).toBe("none");
  });

  test("selects Seatbelt on macOS and wraps the command", () => {
    const sandbox = createSandbox({
      workspace: "/work/project",
      tempDir: "/var/folders/example/T",
      platform: "darwin",
      which: (command) => (command === "sandbox-exec" ? "/usr/bin/sandbox-exec" : null),
    });

    expect(sandbox.backend).toBe("seatbelt");
    expect(sandbox.active).toBe(true);
    expect(describeSandbox(sandbox)).toBe("seatbelt");

    const wrapped = sandbox.wrap({
      cmd: ["/bin/bash", "-c", "echo hi"],
      cwd: "/work/project",
    });
    expect(wrapped.cmd[0]).toBe("/usr/bin/sandbox-exec");
    expect(wrapped.cmd[1]).toBe("-p");
    expect(wrapped.cmd[2]).toContain("(deny file-write*)");
    expect(wrapped.cmd[3]).toBe("--");
    expect(wrapped.cmd.slice(4)).toEqual(["/bin/bash", "-c", "echo hi"]);
    expect(wrapped.cwd).toBe("/work/project");
  });

  test("selects bubblewrap on Linux", () => {
    const sandbox = createSandbox({
      workspace: "/work/project",
      platform: "linux",
      which: (command) => (command === "bwrap" ? "/usr/bin/bwrap" : null),
    });

    expect(sandbox.backend).toBe("bubblewrap");
    const wrapped = sandbox.wrap({ cmd: ["/bin/sh", "-c", "echo hi"], cwd: "/work/project" });
    expect(wrapped.cmd[0]).toBe("/usr/bin/bwrap");
    expect(wrapped.cmd.slice(-2)).toEqual(["-c", "echo hi"]);
    expect(wrapped.cmd).toContain("--chdir");
  });

  test("falls back to no sandbox in auto mode when no backend exists", () => {
    const sandbox = createSandbox({
      workspace: "/work/project",
      mode: "auto",
      platform: "darwin",
      which: () => null,
    });
    expect(sandbox.backend).toBe("none");
    expect(sandbox.active).toBe(false);
  });

  test("fails closed in required mode when no backend exists", () => {
    expect(() =>
      createSandbox({
        workspace: "/work/project",
        mode: "required",
        platform: "linux",
        which: () => null,
      }),
    ).toThrow(/No OS sandbox backend/);
  });
});

describe("bash tool sandboxing", () => {
  test("wraps spawned commands through the sandbox", async () => {
    const cwd = makeTempDir();
    let captured: SandboxCommand | undefined;
    const sandbox: Sandbox = {
      backend: "none",
      active: true,
      wrap: (command) => {
        captured = command;
        return command;
      },
    };

    const output = await bashTool.execute(
      { command: "printf hello", description: "Prints hello" },
      { cwd, sandbox },
    );

    expect(output).toContain("hello");
    expect(captured?.cwd).toBe(cwd);
    expect(captured?.cmd.at(-1)).toBe("printf hello");
  });

  const seatbeltAvailable =
    process.platform === "darwin" && Bun.which("sandbox-exec") !== null;

  test.skipIf(!seatbeltAvailable)(
    "confines writes to the workspace with a real Seatbelt profile",
    async () => {
      const cwd = makeTempDir();
      const sandbox = createSandbox({ workspace: cwd, mode: "required" });

      const inside = await bashTool.execute(
        { command: "printf ok > inside.txt", description: "Writes inside the workspace" },
        { cwd, sandbox },
      );
      expect(inside).toContain("[exit 0]");
      expect(existsSync(join(cwd, "inside.txt"))).toBe(true);

      const outside = join(homedir(), `.sapiens-sandbox-escape-${process.pid}-${Date.now()}`);
      try {
        const blocked = await bashTool.execute(
          { command: `printf no > ${JSON.stringify(outside)}`, description: "Escapes the workspace" },
          { cwd, sandbox },
        );
        expect(blocked).not.toContain("[exit 0]");
        expect(existsSync(outside)).toBe(false);
      } finally {
        rmSync(outside, { force: true });
      }
    },
  );
});
