import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_PERMISSIONS, type PermissionRule } from "@sapiens/config";
import {
  PermissionEngine,
  evaluatePermissionPolicy,
  evaluatePermissionPolicyAll,
  evaluatePermissionRules,
  hasPermissionDeny,
  isPermissionActionDenied,
  matchesPermissionAction,
  matchesPermissionResource,
  pathActionIgnoresCase,
  permissionPolicyFallback,
  permissionPolicyFromRules,
  permissionPolicyOverride,
  reachablePermissionEffects,
  relevantPermissionRules,
  splitShellCommands,
  type PermissionAudit,
  type PermissionOutcome,
  type PermissionReply,
  type PermissionRequest,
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

const askOutside: PermissionRule = { action: "external_directory", resource: "*", effect: "ask" };

async function decide(
  engine: PermissionEngine,
  request: PermissionRequest,
  reply: PermissionReply = "reject",
): Promise<PermissionOutcome> {
  const asked = engine.ask(request);
  if (asked.effect === "ask") {
    engine.reply(asked.id, reply);
  }
  return asked.outcome;
}

describe("permission rules", () => {
  test("matches * and ? wildcards across path separators", () => {
    expect(matchesPermissionResource("*", "/a/b/c")).toBe(true);
    expect(matchesPermissionResource("*.env", "/work/app/.env")).toBe(true);
    expect(matchesPermissionResource("/work/?rc", "/work/src")).toBe(true);
    expect(matchesPermissionResource("src/*.ts", "src/a.ts")).toBe(true);
    expect(matchesPermissionResource("src/*.ts", "lib/a.ts")).toBe(false);
  });

  test("a trailing space-star also matches without arguments", () => {
    expect(matchesPermissionResource("git status *", "git status")).toBe(true);
    expect(matchesPermissionResource("git status *", "git status --short")).toBe(true);
    expect(matchesPermissionResource("git status *", "git log")).toBe(false);
  });

  test("expands home markers in path patterns", () => {
    const homeRule: PermissionRule = {
      action: "read",
      resource: "~/secrets/*",
      effect: "deny",
    };
    expect(
      evaluatePermissionRules([homeRule], "read", join(homedir(), "secrets", "token")).effect,
    ).toBe("deny");
  });

  test("defaults allow everything except .env reads", () => {
    expect(evaluatePermissionRules(DEFAULT_PERMISSIONS, "shell", "rm -rf /").effect).toBe("allow");
    expect(evaluatePermissionRules(DEFAULT_PERMISSIONS, "read", "/work/.env").effect).toBe("ask");
    expect(evaluatePermissionRules(DEFAULT_PERMISSIONS, "read", "/work/.env.local").effect).toBe(
      "ask",
    );
    expect(
      evaluatePermissionRules(DEFAULT_PERMISSIONS, "read", "/work/.env.example").effect,
    ).toBe("allow");
  });

  test("defaults ask before touching paths outside cwd", () => {
    const cwd = makeTempDir();
    const outside = join(makeTempDir(), "file.ts");
    const inside = join(cwd, "file.ts");
    const engine = new PermissionEngine({ rules: DEFAULT_PERMISSIONS, cwd });

    expect(
      engine.evaluate({ tool: "write", action: "edit", resources: [outside], path: outside }).effect,
    ).toBe("ask");
    expect(
      engine.evaluate({ tool: "write", action: "edit", resources: [inside], path: inside }).effect,
    ).toBe("allow");
  });

  test("matches wildcard action patterns", () => {
    expect(matchesPermissionAction("*", "shell")).toBe(true);
    expect(matchesPermissionAction("rea?", "read")).toBe(true);
    expect(matchesPermissionAction("edit", "read")).toBe(false);
  });

  test("wildcard actions participate in last-match-wins", () => {
    const denied = evaluatePermissionRules(
      [
        { action: "*", resource: "*", effect: "allow" },
        { action: "shell", resource: "rm *", effect: "deny" },
      ],
      "shell",
      "rm -rf build",
    );
    expect(denied.effect).toBe("deny");

    const blanket = evaluatePermissionRules(
      [{ action: "*", resource: "*", effect: "deny" }],
      "read",
      "/work/app.ts",
    );
    expect(blanket.effect).toBe("deny");
  });

  test("path actions ignore case on macOS and Windows only", () => {
    expect(pathActionIgnoresCase("read", undefined, "darwin")).toBe(true);
    expect(pathActionIgnoresCase("edit", undefined, "win32")).toBe(true);
    expect(pathActionIgnoresCase("external_directory", undefined, "linux")).toBe(false);
    expect(pathActionIgnoresCase("shell", undefined, "darwin")).toBe(false);
    expect(matchesPermissionResource("*.ENV", "/work/.env", true)).toBe(true);
    expect(matchesPermissionResource("*.ENV", "/work/.env", false)).toBe(false);
  });

  test("last matching rule wins and no match asks", () => {
    const lastWins = evaluatePermissionRules(
      rules({ action: "shell", resource: "*", effect: "deny" }),
      "shell",
      "rm -rf build",
    );
    expect(lastWins.effect).toBe("deny");

    const noMatch = evaluatePermissionRules(
      [{ action: "shell", resource: "git *", effect: "allow" }],
      "shell",
      "npm test",
    );
    expect(noMatch.effect).toBe("ask");
    expect(noMatch.reason).toBe("default");
  });
});

describe("permission policy", () => {
  test("override stacks last-match-wins layers", () => {
    const base = permissionPolicyFromRules([{ action: "*", resource: "*", effect: "allow" }]);
    const policy = permissionPolicyOverride(base, [
      { action: "shell", resource: "*", effect: "deny" },
    ]);

    expect(evaluatePermissionPolicy(policy, "shell", "rm -rf build").effect).toBe("deny");
    expect(evaluatePermissionPolicy(policy, "read", "/work/app.ts").effect).toBe("allow");
  });

  test("fallback settles ask without overriding allow or deny", () => {
    const base = permissionPolicyFromRules([
      { action: "read", resource: "*", effect: "allow" },
      { action: "shell", resource: "*", effect: "ask" },
      { action: "shell", resource: "rm *", effect: "deny" },
    ]);
    const policy = permissionPolicyFallback(
      base,
      permissionPolicyFromRules([{ action: "shell", resource: "git *", effect: "allow" }]),
    );

    expect(evaluatePermissionPolicy(policy, "shell", "git push").effect).toBe("allow");
    expect(evaluatePermissionPolicy(policy, "shell", "rm -rf /").effect).toBe("deny");
    expect(evaluatePermissionPolicy(policy, "read", "secret.txt").effect).toBe("allow");
  });

  test("reports reachable effects and whole-action denial", () => {
    const blanket = permissionPolicyFromRules([{ action: "shell", resource: "*", effect: "deny" }]);
    expect(isPermissionActionDenied(blanket, "shell")).toBe(true);

    const mixed = permissionPolicyFromRules([
      { action: "shell", resource: "*", effect: "deny" },
      { action: "shell", resource: "git *", effect: "allow" },
    ]);
    expect(isPermissionActionDenied(mixed, "shell")).toBe(false);
    expect(hasPermissionDeny(mixed, "shell")).toBe(true);
    expect(reachablePermissionEffects(mixed, "shell")).toEqual(new Set(["deny", "allow"]));
    expect(evaluatePermissionPolicyAll(mixed, "shell", ["rm -rf /", "git push"])).toBe("deny");
  });

  test("lists relevant rules in precedence order", () => {
    const base = permissionPolicyFromRules([{ action: "shell", resource: "*", effect: "ask" }]);
    const policy = permissionPolicyFallback(
      base,
      permissionPolicyFromRules([{ action: "shell", resource: "git *", effect: "allow" }]),
    );
    expect(relevantPermissionRules(policy, "shell").map((rule) => rule.effect)).toEqual([
      "allow",
      "ask",
    ]);
  });
});

describe("permission requests", () => {
  test("splits shell commands without breaking quotes", () => {
    expect(splitShellCommands("git status && npm test; echo hi")).toEqual([
      "git status",
      "npm test",
      "echo hi",
    ]);
    expect(splitShellCommands("echo 'a && b' | grep a")).toEqual(["echo 'a && b'", "grep a"]);
    expect(splitShellCommands("echo \"a; b\"")).toEqual(["echo \"a; b\""]);
    expect(splitShellCommands("")).toEqual([]);
  });

  test("splits background commands without breaking redirections", () => {
    expect(splitShellCommands("sleep 1 & echo done")).toEqual(["sleep 1", "echo done"]);
    expect(splitShellCommands("echo hi 2>&1 && ls")).toEqual(["echo hi 2>&1", "ls"]);
    expect(splitShellCommands("make &> build.log")).toEqual(["make &> build.log"]);
  });

  test("surfaces command substitutions as separate resources", () => {
    expect(splitShellCommands("echo $(rm -rf /)")).toEqual(["echo $(rm -rf /)", "rm -rf /"]);
    expect(splitShellCommands("echo $(cd /tmp; ls)")).toEqual([
      "echo $(cd /tmp; ls)",
      "cd /tmp",
      "ls",
    ]);
    expect(splitShellCommands("echo \"$(id)\"")).toEqual(["echo \"$(id)\"", "id"]);
    expect(splitShellCommands("echo `ls`")).toEqual(["echo `ls`", "ls"]);
    expect(splitShellCommands("echo $((1 + 2))")).toEqual(["echo $((1 + 2))"]);
  });

  test("ignores comments and heredoc bodies", () => {
    expect(splitShellCommands("ls # a; b")).toEqual(["ls"]);
    expect(splitShellCommands("echo a#b")).toEqual(["echo a#b"]);
    expect(splitShellCommands("cat <<EOF\nrm -rf /\nEOF\nls")).toEqual(["cat <<EOF", "ls"]);
    expect(splitShellCommands("cat <<-'EOF'\n\trm -rf /\n\tEOF\nls")).toEqual(["cat <<-'EOF'", "ls"]);
  });

  test("applies the effect lattice across multiple resources", () => {
    const cwd = makeTempDir();
    const engine = new PermissionEngine({
      rules: rules({ action: "shell", resource: "rm *", effect: "deny" }),
      cwd,
    });

    expect(
      engine.evaluate({ tool: "shell", action: "shell", resources: ["ls", "rm -rf build"] }).effect,
    ).toBe("deny");
    expect(
      engine.evaluate({ tool: "shell", action: "shell", resources: ["ls", "pwd"] }).effect,
    ).toBe("allow");
  });

  test("a grant must cover every asking resource", () => {
    const cwd = makeTempDir();
    const engine = new PermissionEngine({
      rules: rules({ action: "shell", resource: "git *", effect: "ask" }),
      cwd,
      sessionGrants: [{ action: "shell", resource: "git push", effect: "allow" }],
    });

    expect(
      engine.evaluate({ tool: "shell", action: "shell", resources: ["git push", "git pull"] }).effect,
    ).toBe("ask");
  });
});

describe("pending requests", () => {
  function askEdit(
    engine: PermissionEngine,
    path: string,
    options: { id: string; batch: string; save?: string[] },
  ) {
    return engine.ask({
      tool: "write",
      action: "edit",
      resources: [path],
      path,
      ...(options.save !== undefined ? { save: options.save } : {}),
      source: { type: "tool", id: options.id, messageID: options.batch },
    });
  }

  test("registers pending requests and resolves on reply", async () => {
    const cwd = makeTempDir();
    const outside = join(makeTempDir(), "file.ts");
    const engine = new PermissionEngine({ rules: rules(askOutside), cwd });

    const asked = askEdit(engine, outside, { id: "call-1", batch: "turn-1" });
    expect(asked.effect).toBe("ask");
    expect(engine.listPending().map((pending) => pending.id)).toEqual([asked.id]);

    expect(engine.reply(asked.id, "once")).toMatchObject({ ok: true });
    await expect(asked.outcome).resolves.toMatchObject({ effect: "allow", approvedBy: "user" });
    expect(engine.listPending()).toHaveLength(0);
  });

  test("rejects every pending request in the session", async () => {
    const cwd = makeTempDir();
    const outsideDir = makeTempDir();
    const engine = new PermissionEngine({ rules: rules(askOutside), cwd });

    const first = askEdit(engine, join(outsideDir, "a.ts"), { id: "a", batch: "turn-1" });
    const second = askEdit(engine, join(outsideDir, "b.ts"), { id: "b", batch: "turn-1" });
    const other = askEdit(engine, join(outsideDir, "c.ts"), { id: "c", batch: "turn-2" });

    const result = engine.reply(first.id, "reject", "Use a temp dir.");
    expect(result.canceledPendingIds).toEqual([second.id, other.id]);
    expect(engine.listPending()).toHaveLength(0);
    await expect(first.outcome).resolves.toMatchObject({
      effect: "deny",
      message: "Use a temp dir.",
    });
    await expect(second.outcome).resolves.toMatchObject({ effect: "deny" });
    await expect(other.outcome).resolves.toMatchObject({ effect: "deny" });
  });

  test("emits request and result events through the sink", async () => {
    const cwd = makeTempDir();
    const outside = join(makeTempDir(), "file.ts");
    const emitted: string[] = [];
    const engine = new PermissionEngine({
      rules: rules(askOutside),
      cwd,
      sink: {
        request: (event) => emitted.push(`request:${event.id}`),
        result: (event) => emitted.push(`result:${event.id}:${event.approval}`),
      },
    });

    const asked = askEdit(engine, outside, { id: "a", batch: "turn-1" });
    expect(emitted).toEqual([`request:${asked.id}`]);
    engine.reply(asked.id, "once");
    expect(emitted).toEqual([`request:${asked.id}`, `result:${asked.id}:once`]);
  });

  test("close rejects pending and fails closed afterwards", async () => {
    const cwd = makeTempDir();
    const outsideDir = makeTempDir();
    const engine = new PermissionEngine({ rules: rules(askOutside), cwd });
    const asked = askEdit(engine, join(outsideDir, "file.ts"), { id: "a", batch: "turn-1" });

    engine.close();
    await expect(asked.outcome).resolves.toMatchObject({ effect: "deny" });
    expect(engine.listPending()).toHaveLength(0);

    const later = askEdit(engine, join(outsideDir, "later.ts"), { id: "b", batch: "turn-2" });
    expect(later.effect).toBe("deny");
    await expect(later.outcome).resolves.toMatchObject({ effect: "deny" });
  });

  test("audits source, metadata, and the matched rule", async () => {
    const cwd = makeTempDir();
    const audits: PermissionAudit[] = [];
    const engine = new PermissionEngine({
      rules: rules(),
      cwd,
      onAudit: (audit) => audits.push(audit),
    });

    const asked = engine.ask({
      tool: "shell",
      action: "shell",
      resources: ["ls"],
      metadata: { command: "ls" },
      source: { type: "tool", id: "call-1", messageID: "turn-1" },
    });
    await asked.outcome;

    expect(audits[0]).toMatchObject({
      action: "shell",
      resources: ["ls"],
      decision: "allow",
      source: { type: "tool", id: "call-1", messageID: "turn-1" },
      metadata: { command: "ls" },
    });
    expect(audits[0]?.rule).toMatchObject({ action: "*", resource: "*", effect: "allow" });
  });

  test("auto mode settles ask without registering pending", async () => {
    const cwd = makeTempDir();
    const outside = join(makeTempDir(), "file.ts");
    const engine = new PermissionEngine({ rules: rules(askOutside), cwd, autoApprove: true });

    const asked = askEdit(engine, outside, { id: "a", batch: "turn-1" });
    expect(asked.effect).toBe("allow");
    expect(engine.listPending()).toHaveLength(0);
    await expect(asked.outcome).resolves.toMatchObject({ effect: "allow", approvedBy: "auto" });
  });

  test("always releases pending requests covered by the saved grant", async () => {
    const cwd = makeTempDir();
    const outsideDir = makeTempDir();
    const engine = new PermissionEngine({ rules: rules(askOutside), cwd });

    const first = askEdit(engine, join(outsideDir, "first.ts"), {
      id: "a",
      batch: "turn-1",
      save: [join(outsideDir, "*")],
    });
    const sibling = askEdit(engine, join(outsideDir, "second.ts"), { id: "b", batch: "turn-1" });
    const unrelated = askEdit(engine, join(makeTempDir(), "other.ts"), {
      id: "c",
      batch: "turn-2",
    });

    const result = engine.reply(first.id, "always");
    expect(result.releasedPendingIds).toEqual([sibling.id]);
    expect(engine.listPending().map((pending) => pending.id)).toEqual([unrelated.id]);
    await expect(sibling.outcome).resolves.toMatchObject({ effect: "allow", approvedBy: "session" });
    engine.close();
  });
});

describe("PermissionEngine", () => {
  test("allows workspace edits through the default posture", async () => {
    const cwd = makeTempDir();
    const engine = new PermissionEngine({ rules: rules(), cwd });
    const outcome = await decide(engine, {
      tool: "edit",
      action: "edit",
      resources: [join(cwd, "src/app.ts")],
      path: join(cwd, "src/app.ts"),
    });
    expect(outcome.effect).toBe("allow");
    expect(outcome.approvedBy).toBe("rule");
  });

  test("asks before editing outside the workspace", async () => {
    const cwd = makeTempDir();
    const outside = join(makeTempDir(), "elsewhere.ts");
    const engine = new PermissionEngine({ rules: rules(askOutside), cwd });

    expect(
      engine.evaluate({ tool: "write", action: "edit", resources: [outside], path: outside }).effect,
    ).toBe("ask");

    const outcome = await decide(
      engine,
      { tool: "write", action: "edit", resources: [outside], path: outside },
      "once",
    );
    expect(outcome.effect).toBe("allow");
    expect(outcome.approvedBy).toBe("user");
  });

  test("asks for .env reads through the default rules", async () => {
    const cwd = makeTempDir();
    const sensitive = join(cwd, ".env");
    const engine = new PermissionEngine({ rules: rules(), cwd });

    expect(
      engine.evaluate({ tool: "read", action: "read", resources: [sensitive], path: sensitive }).effect,
    ).toBe("ask");

    const outcome = await decide(
      engine,
      { tool: "read", action: "read", resources: [sensitive], path: sensitive },
      "reject",
    );
    expect(outcome.effect).toBe("deny");
  });

  test("auto-approves asks but never an explicit deny", async () => {
    const cwd = makeTempDir();
    const outside = join(makeTempDir(), "file.ts");
    const engine = new PermissionEngine({ rules: rules(askOutside), cwd, autoApprove: true });

    const ask = await decide(engine, {
      tool: "write",
      action: "edit",
      resources: [outside],
      path: outside,
    });
    expect(ask.effect).toBe("allow");
    expect(ask.approvedBy).toBe("auto");

    const denyEngine = new PermissionEngine({
      rules: rules({ action: "shell", resource: "*", effect: "deny" }),
      cwd,
      autoApprove: true,
    });
    const denied = await decide(denyEngine, {
      tool: "shell",
      action: "shell",
      resources: ["rm -rf /"],
    });
    expect(denied.effect).toBe("deny");
    expect(denied.approvedBy).toBe("rule");
  });

  test("remembers session grants from save patterns and fails closed without a reply", async () => {
    const cwd = makeTempDir();
    const outsideDir = makeTempDir();
    const firstPath = join(outsideDir, "first.ts");
    const sibling = join(outsideDir, "second.ts");
    const grants: PermissionRule[] = [];
    const engine = new PermissionEngine({ rules: rules(askOutside), cwd, sessionGrants: grants });

    const first = await decide(
      engine,
      {
        tool: "write",
        action: "edit",
        resources: [firstPath],
        path: firstPath,
        save: [join(outsideDir, "*")],
      },
      "always",
    );
    expect(first.approvedBy).toBe("user");
    expect(grants).toHaveLength(1);

    const second = await decide(engine, {
      tool: "write",
      action: "edit",
      resources: [sibling],
      path: sibling,
    });
    expect(second.effect).toBe("allow");
    expect(second.approvedBy).toBe("session");

    const denied = await decide(engine, {
      tool: "write",
      action: "edit",
      resources: [join(makeTempDir(), "other.ts")],
      path: join(makeTempDir(), "other.ts"),
    });
    expect(denied.effect).toBe("deny");
    expect(denied.approvedBy).toBe("reject");
  });

  test("session grants never override an explicit deny", async () => {
    const cwd = makeTempDir();
    const engine = new PermissionEngine({
      rules: rules({ action: "shell", resource: "rm *", effect: "deny" }),
      cwd,
      sessionGrants: [{ action: "shell", resource: "*", effect: "allow" }],
    });

    const outcome = await decide(engine, {
      tool: "shell",
      action: "shell",
      resources: ["rm -rf build"],
    });
    expect(outcome.effect).toBe("deny");
    expect(outcome.approvedBy).toBe("rule");
  });

  test("always without a save pattern stores no grant", async () => {
    const cwd = makeTempDir();
    const outside = join(makeTempDir(), "file.ts");
    const grants: PermissionRule[] = [];
    const engine = new PermissionEngine({ rules: rules(askOutside), cwd, sessionGrants: grants });

    await decide(
      engine,
      { tool: "write", action: "edit", resources: [outside], path: outside },
      "always",
    );
    expect(grants).toHaveLength(0);
  });

  test("audits each decision", async () => {
    const cwd = makeTempDir();
    const audits: PermissionAudit[] = [];
    const engine = new PermissionEngine({
      rules: rules(),
      cwd,
      onAudit: (audit) => audits.push(audit),
    });

    await decide(engine, { tool: "read", action: "read", resources: [join(cwd, "a.ts")] });
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      tool: "read",
      action: "read",
      decision: "allow",
      approvedBy: "rule",
    });
  });
});
