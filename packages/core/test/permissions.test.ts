import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_PERMISSIONS, type PermissionRule } from "@sapiens/config";
import {
  PermissionEngine,
  evaluatePermissionRules,
  matchesPermissionResource,
  type PermissionAudit,
} from "../src/index";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "sapiens-perm-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function rules(...extra: PermissionRule[]): PermissionRule[] {
  return [...DEFAULT_PERMISSIONS, ...extra];
}

describe("permission rules", () => {
  test("matches * and ? wildcards across path separators", () => {
    expect(matchesPermissionResource("*", "/a/b/c")).toBe(true);
    expect(matchesPermissionResource("*.env", "/work/app/.env")).toBe(true);
    expect(matchesPermissionResource("/work/?rc", "/work/src")).toBe(true);
    expect(matchesPermissionResource("src/*.ts", "src/a.ts")).toBe(true);
    expect(matchesPermissionResource("src/*.ts", "lib/a.ts")).toBe(false);
  });

  test("last matching rule wins and no match asks", () => {
    const lastWins = evaluatePermissionRules(
      rules({ action: "bash", resource: "*", effect: "deny" }),
      "bash",
      "rm -rf build",
    );
    expect(lastWins.effect).toBe("deny");

    const noMatch = evaluatePermissionRules(
      [{ action: "bash", resource: "git *", effect: "allow" }],
      "bash",
      "npm test",
    );
    expect(noMatch.effect).toBe("ask");
    expect(noMatch.reason).toBe("default");
  });
});

describe("PermissionEngine", () => {
  test("allows workspace edits through the default posture", async () => {
    const cwd = makeTempDir();
    const engine = new PermissionEngine({ rules: rules(), cwd });
    const outcome = await engine.authorize({
      tool: "edit",
      action: "edit",
      resource: join(cwd, "src/app.ts"),
      path: join(cwd, "src/app.ts"),
    });
    expect(outcome.effect).toBe("allow");
    expect(outcome.approvedBy).toBe("rule");
  });

  test("asks before editing outside the workspace", async () => {
    const cwd = makeTempDir();
    const outside = join(makeTempDir(), "elsewhere.ts");
    const engine = new PermissionEngine({ rules: rules(), cwd });

    expect(
      engine.evaluate({ tool: "write", action: "edit", resource: outside, path: outside }).effect,
    ).toBe("ask");

    const called: string[] = [];
    const outcome = await engine.authorize(
      { tool: "write", action: "edit", resource: outside, path: outside },
      async () => {
        called.push("asked");
        return "once";
      },
    );
    expect(called).toEqual(["asked"]);
    expect(outcome.effect).toBe("allow");
    expect(outcome.approvedBy).toBe("user");
  });

  test("forces approval for sensitive paths even when rules allow", async () => {
    const cwd = makeTempDir();
    const sensitive = join(cwd, ".env");
    const engine = new PermissionEngine({ rules: rules(), cwd });

    expect(
      engine.evaluate({ tool: "read", action: "read", resource: sensitive, path: sensitive }).effect,
    ).toBe("ask");

    const outcome = await engine.authorize(
      { tool: "read", action: "read", resource: sensitive, path: sensitive },
      async () => "reject",
    );
    expect(outcome.effect).toBe("deny");
  });

  test("auto-approves asks but never an explicit deny", async () => {
    const cwd = makeTempDir();
    const outside = join(makeTempDir(), "file.ts");
    const engine = new PermissionEngine({ rules: rules(), cwd, autoApprove: true });

    const ask = await engine.authorize({
      tool: "write",
      action: "edit",
      resource: outside,
      path: outside,
    });
    expect(ask.effect).toBe("allow");
    expect(ask.approvedBy).toBe("auto");

    const denyEngine = new PermissionEngine({
      rules: rules({ action: "bash", resource: "*", effect: "deny" }),
      cwd,
      autoApprove: true,
    });
    const denied = await denyEngine.authorize({
      tool: "bash",
      action: "bash",
      resource: "rm -rf /",
    });
    expect(denied.effect).toBe("deny");
    expect(denied.approvedBy).toBe("rule");
  });

  test("remembers session grants and fails closed without an approver", async () => {
    const cwd = makeTempDir();
    const outside = join(makeTempDir(), "file.ts");
    const grants = new Set<string>();
    const engine = new PermissionEngine({ rules: rules(), cwd, sessionGrants: grants });

    const first = await engine.authorize(
      { tool: "write", action: "edit", resource: outside, path: outside },
      async () => "session",
    );
    expect(first.approvedBy).toBe("user");

    const second = await engine.authorize({
      tool: "write",
      action: "edit",
      resource: outside,
      path: outside,
    });
    expect(second.effect).toBe("allow");
    expect(second.approvedBy).toBe("session");

    const denied = await engine.authorize({
      tool: "write",
      action: "edit",
      resource: join(makeTempDir(), "other.ts"),
      path: join(makeTempDir(), "other.ts"),
    });
    expect(denied.effect).toBe("deny");
    expect(denied.approvedBy).toBe("reject");
  });

  test("audits each decision", async () => {
    const cwd = makeTempDir();
    const audits: PermissionAudit[] = [];
    const engine = new PermissionEngine({
      rules: rules(),
      cwd,
      onAudit: (audit) => audits.push(audit),
    });

    await engine.authorize({ tool: "read", action: "read", resource: join(cwd, "a.ts") });
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      tool: "read",
      action: "read",
      decision: "allow",
      approvedBy: "rule",
    });
  });
});
