import { realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { PermissionAction, PermissionEffect, PermissionRule } from "@sapiens/config";
import { isSensitivePath } from "@sapiens/tools";

export type PermissionApprovalChoice = "once" | "session" | "reject";

export interface PermissionRequest {
  tool: string;
  action: PermissionAction;
  resource: string;
  path?: string;
}

export type PermissionReason =
  | "rule"
  | "default"
  | "sensitive"
  | "external"
  | "session"
  | "auto"
  | "rejected";

export interface PermissionAudit {
  at: string;
  tool: string;
  action: PermissionAction;
  resource: string;
  decision: "allow" | "deny";
  approvedBy: "rule" | "session" | "auto" | "user" | "reject";
  reason: PermissionReason;
}

export interface PermissionOutcome {
  effect: "allow" | "deny";
  approvedBy: PermissionAudit["approvedBy"];
  reason: PermissionReason;
  rule?: PermissionRule;
}

export type PermissionApprover = (
  request: PermissionRequest,
) => Promise<PermissionApprovalChoice>;

export interface PermissionEngineOptions {
  rules: readonly PermissionRule[];
  cwd: string;
  autoApprove?: boolean;
  sessionGrants?: Set<string>;
  onAudit?: (audit: PermissionAudit) => void;
}

interface EvaluatedEffect {
  effect: PermissionEffect;
  reason: PermissionReason;
  rule?: PermissionRule;
}

const MUTATION_ACTIONS = new Set<PermissionAction>(["edit", "bash"]);

function normalizeResource(resource: string): string {
  return resource.replaceAll("\\", "/");
}

function wildcardRegExp(pattern: string): RegExp {
  let source = "^";
  for (const character of normalizeResource(pattern)) {
    if (character === "*") {
      source += ".*";
    } else if (character === "?") {
      source += ".";
    } else {
      source += character.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }
  }
  source += "$";
  return new RegExp(source, process.platform === "win32" ? "i" : "");
}

const matcherCache = new Map<string, RegExp>();

export function matchesPermissionResource(pattern: string, resource: string): boolean {
  let matcher = matcherCache.get(pattern);
  if (matcher === undefined) {
    matcher = wildcardRegExp(pattern);
    matcherCache.set(pattern, matcher);
  }
  return matcher.test(normalizeResource(resource));
}

export function evaluatePermissionRules(
  rules: readonly PermissionRule[],
  action: PermissionAction,
  resource: string,
): EvaluatedEffect {
  let matched: PermissionRule | undefined;
  for (const rule of rules) {
    if (rule.action === action && matchesPermissionResource(rule.resource, resource)) {
      matched = rule;
    }
  }
  if (matched === undefined) {
    return { effect: "ask", reason: "default" };
  }
  return { effect: matched.effect, reason: "rule", rule: matched };
}

function canonicalPath(path: string): string {
  const resolved = resolve(path);
  let current = resolved;
  const missing: string[] = [];
  for (;;) {
    try {
      const real = realpathSync(current);
      return missing.length === 0 ? real : join(real, ...missing.reverse());
    } catch {
      const parent = dirname(current);
      if (parent === current) {
        return resolved;
      }
      missing.push(basename(current));
      current = parent;
    }
  }
}

export function isPathWithin(root: string, target: string): boolean {
  const relativePath = relative(canonicalPath(root), canonicalPath(target));
  return (
    relativePath.length === 0 ||
    (relativePath !== ".." && !relativePath.startsWith(`..${sep}`) && !isAbsolute(relativePath))
  );
}

function isVcsWrite(request: PermissionRequest): boolean {
  if (request.action !== "edit" || request.path === undefined) {
    return false;
  }
  return normalizeResource(request.path)
    .toLowerCase()
    .split("/")
    .includes(".git");
}

function combineEffects(effects: readonly EvaluatedEffect[]): EvaluatedEffect {
  const deny = effects.find((effect) => effect.effect === "deny");
  if (deny !== undefined) {
    return deny;
  }
  const ask = effects.find((effect) => effect.effect === "ask");
  if (ask !== undefined) {
    return ask;
  }
  return effects[0] ?? { effect: "ask", reason: "default" };
}

function grantKey(action: PermissionAction, resource: string): string {
  return `${action}:${normalizeResource(resource)}`;
}

export class PermissionEngine {
  private readonly rules: readonly PermissionRule[];
  private readonly cwd: string;
  private readonly autoApprove: boolean;
  private readonly grants: Set<string>;
  private readonly onAudit: ((audit: PermissionAudit) => void) | undefined;

  constructor(options: PermissionEngineOptions) {
    this.rules = options.rules;
    this.cwd = options.cwd;
    this.autoApprove = options.autoApprove === true;
    this.grants = options.sessionGrants ?? new Set<string>();
    this.onAudit = options.onAudit;
  }

  evaluate(request: PermissionRequest): EvaluatedEffect {
    const effects: EvaluatedEffect[] = [
      evaluatePermissionRules(this.rules, request.action, request.resource),
    ];

    if (
      request.path !== undefined &&
      MUTATION_ACTIONS.has(request.action) &&
      !isPathWithin(this.cwd, request.path)
    ) {
      const external = evaluatePermissionRules(
        this.rules,
        "external_directory",
        normalizeResource(request.path),
      );
      effects.push({ ...external, reason: external.reason === "rule" ? "external" : external.reason });
    }

    if (
      request.path !== undefined &&
      (request.action === "read" || request.action === "edit") &&
      (isSensitivePath(request.path) || isVcsWrite(request))
    ) {
      effects.push({ effect: "ask", reason: "sensitive" });
    }

    return combineEffects(effects);
  }

  private audit(
    request: PermissionRequest,
    decision: "allow" | "deny",
    approvedBy: PermissionAudit["approvedBy"],
    reason: PermissionReason,
  ): void {
    this.onAudit?.({
      at: new Date().toISOString(),
      tool: request.tool,
      action: request.action,
      resource: request.resource,
      decision,
      approvedBy,
      reason,
    });
  }

  async authorize(
    request: PermissionRequest,
    approve?: PermissionApprover,
  ): Promise<PermissionOutcome> {
    const evaluated = this.evaluate(request);

    if (evaluated.effect === "allow") {
      this.audit(request, "allow", "rule", evaluated.reason);
      return {
        effect: "allow",
        approvedBy: "rule",
        reason: evaluated.reason,
        ...(evaluated.rule !== undefined ? { rule: evaluated.rule } : {}),
      };
    }

    if (evaluated.effect === "deny") {
      this.audit(request, "deny", "rule", evaluated.reason);
      return {
        effect: "deny",
        approvedBy: "rule",
        reason: evaluated.reason,
        ...(evaluated.rule !== undefined ? { rule: evaluated.rule } : {}),
      };
    }

    const key = grantKey(request.action, request.resource);
    if (this.grants.has(key)) {
      this.audit(request, "allow", "session", "session");
      return { effect: "allow", approvedBy: "session", reason: "session" };
    }

    if (this.autoApprove) {
      this.audit(request, "allow", "auto", "auto");
      return { effect: "allow", approvedBy: "auto", reason: "auto" };
    }

    if (approve === undefined) {
      this.audit(request, "deny", "reject", "rejected");
      return { effect: "deny", approvedBy: "reject", reason: "rejected" };
    }

    const choice = await approve(request);
    if (choice === "once" || choice === "session") {
      if (choice === "session") {
        this.grants.add(key);
      }
      this.audit(request, "allow", "user", "rule");
      return {
        effect: "allow",
        approvedBy: "user",
        reason: "rule",
        ...(evaluated.rule !== undefined ? { rule: evaluated.rule } : {}),
      };
    }

    this.audit(request, "deny", "reject", "rejected");
    return { effect: "deny", approvedBy: "reject", reason: "rejected" };
  }
}
