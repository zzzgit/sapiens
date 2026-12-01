import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { PermissionAction, PermissionEffect, PermissionRule } from "@sapiens/config";

export type PermissionReply = "once" | "always" | "reject";

export interface PermissionSource {
  type: "tool";
  id: string;
  messageID?: string;
}

export interface PermissionRequest {
  tool: string;
  action: PermissionAction;
  resources: readonly string[];
  path?: string;
  /**
   * Patterns an "always" approval may store. Tools supply these so one approval
   * can cover related resources (a directory, a site) instead of one exact path.
   */
  save?: readonly string[];
  metadata?: Readonly<Record<string, unknown>>;
  source?: PermissionSource;
}

export type PermissionReason =
  | "rule"
  | "default"
  | "external"
  | "session"
  | "auto"
  | "rejected";

export interface PermissionAudit {
  at: string;
  tool: string;
  action: PermissionAction;
  resources: readonly string[];
  decision: "allow" | "deny";
  approvedBy: "rule" | "session" | "auto" | "user" | "reject";
  reason: PermissionReason;
  rule?: PermissionRule;
  message?: string;
  source?: PermissionSource;
  metadata?: Readonly<Record<string, unknown>>;
}

export interface PermissionOutcome {
  effect: "allow" | "deny";
  approvedBy: PermissionAudit["approvedBy"];
  reason: PermissionReason;
  rule?: PermissionRule;
  message?: string;
}

export interface PendingPermissionRequest {
  id: string;
  request: PermissionRequest;
}

export interface PermissionAskResult {
  id: string;
  effect: PermissionEffect;
  outcome: Promise<PermissionOutcome>;
}

export interface PermissionReplyResult {
  ok: boolean;
  canceledPendingIds: string[];
  releasedPendingIds: string[];
}

export interface PermissionEventSink {
  request(event: {
    id: string;
    tool: string;
    action: PermissionAction;
    resources: readonly string[];
    save?: readonly string[];
  }): void;
  result(event: {
    id: string;
    tool: string;
    action: PermissionAction;
    resources: readonly string[];
    approval: PermissionReply;
    approved: boolean;
    message?: string;
  }): void;
}

export interface PermissionEngineOptions {
  rules: readonly PermissionRule[];
  cwd: string;
  autoApprove?: boolean;
  sessionGrants?: PermissionRule[];
  onGrant?: (rule: PermissionRule) => void;
  onAudit?: (audit: PermissionAudit) => void;
  sink?: PermissionEventSink;
}

interface EvaluatedEffect {
  effect: PermissionEffect;
  reason: PermissionReason;
  rule?: PermissionRule;
}

interface PendingEntry {
  request: PermissionRequest;
  resolve: (outcome: PermissionOutcome) => void;
}

const EXTERNAL_PATH_ACTIONS = new Set<PermissionAction>(["read", "edit"]);

function normalizeResource(resource: string): string {
  return resource.replaceAll("\\", "/");
}

/** Actions whose resources are file paths, and therefore match case-insensitively on macOS/Windows. */
const PATH_ACTIONS = new Set<string>(["read", "edit", "external_directory"]);

const WINDOWS_PATH = /^(?:[a-z][a-z0-9-]{1,62}:)?(?:[A-Za-z]:[\\/]|\/\/|\\\\)/;

export function pathActionIgnoresCase(
  action: string,
  resource?: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  if (!PATH_ACTIONS.has(action)) {
    return false;
  }
  return (
    platform === "darwin" ||
    platform === "win32" ||
    (resource !== undefined && WINDOWS_PATH.test(normalizeResource(resource)))
  );
}

function wildcardRegExp(pattern: string, ignoreCase: boolean): RegExp {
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
  return new RegExp(source, ignoreCase ? "is" : "s");
}

const matcherCache = new Map<string, RegExp>();

function cachedMatcher(pattern: string, ignoreCase: boolean): RegExp {
  const key = `${ignoreCase ? "i" : "s"}:${pattern}`;
  let matcher = matcherCache.get(key);
  if (matcher === undefined) {
    matcher = wildcardRegExp(pattern, ignoreCase);
    matcherCache.set(key, matcher);
  }
  return matcher;
}

export function matchesPermissionResource(
  pattern: string,
  resource: string,
  ignoreCase = process.platform === "win32",
): boolean {
  const normalized = normalizeResource(resource);
  if (cachedMatcher(pattern, ignoreCase).test(normalized)) {
    return true;
  }
  if (pattern.endsWith(" *")) {
    return cachedMatcher(pattern.slice(0, -2), ignoreCase).test(normalized);
  }
  return false;
}

function expandHomePattern(pattern: string): string {
  if (pattern === "~") {
    return homedir();
  }
  if (pattern.startsWith("~/")) {
    return join(homedir(), pattern.slice(2));
  }
  if (pattern === "$HOME") {
    return homedir();
  }
  if (pattern.startsWith("$HOME/")) {
    return join(homedir(), pattern.slice(6));
  }
  return pattern;
}

export function matchesPermissionAction(pattern: string, action: string): boolean {
  return cachedMatcher(pattern, false).test(normalizeResource(action));
}

function matchPermissionRule(
  rules: readonly PermissionRule[],
  action: string,
  resource: string,
): PermissionRule | undefined {
  const ignoreCase = pathActionIgnoresCase(action, resource);
  return rules.findLast((rule) => {
    if (!matchesPermissionAction(rule.action, action)) {
      return false;
    }
    const pattern = PATH_ACTIONS.has(action) ? expandHomePattern(rule.resource) : rule.resource;
    return matchesPermissionResource(pattern, resource, ignoreCase);
  });
}

export function evaluatePermissionRules(
  rules: readonly PermissionRule[],
  action: PermissionAction,
  resource: string,
): EvaluatedEffect {
  const matched = matchPermissionRule(rules, action, resource);
  if (matched === undefined) {
    return { effect: "ask", reason: "default" };
  }
  return { effect: matched.effect, reason: "rule", rule: matched };
}

/**
 * Composable permission policy. `override` stacks ordered last-match-wins
 * layers (defaults -> global -> project -> agent); `fallback` settles an `ask`
 * without ever overriding an existing `allow` or `deny`.
 */
export type PermissionPolicy =
  | { readonly _tag: "rules"; readonly rules: readonly PermissionRule[] }
  | { readonly _tag: "override"; readonly base: PermissionPolicy; readonly next: readonly PermissionRule[] }
  | { readonly _tag: "fallback"; readonly base: PermissionPolicy; readonly secondary: PermissionPolicy };

export function permissionPolicyFromRules(
  ...rulesets: readonly (readonly PermissionRule[])[]
): PermissionPolicy {
  return { _tag: "rules", rules: rulesets.flat() };
}

export function permissionPolicyOverride(
  base: PermissionPolicy,
  ...rulesets: readonly (readonly PermissionRule[])[]
): PermissionPolicy {
  const next = rulesets.flat();
  if (next.length === 0) {
    return base;
  }
  if (base._tag === "rules") {
    return { _tag: "rules", rules: [...base.rules, ...next] };
  }
  return { _tag: "override", base, next };
}

export function permissionPolicyFallback(
  base: PermissionPolicy,
  secondary: PermissionPolicy,
): PermissionPolicy {
  if (isEmptyPermissionPolicy(base)) {
    return secondary;
  }
  if (isEmptyPermissionPolicy(secondary)) {
    return base;
  }
  return { _tag: "fallback", base, secondary };
}

function isEmptyPermissionPolicy(policy: PermissionPolicy): boolean {
  return policy._tag === "rules" && policy.rules.length === 0;
}

function evaluatePolicyRule(
  policy: PermissionPolicy,
  action: string,
  resource: string,
): PermissionRule | undefined {
  switch (policy._tag) {
    case "rules":
      return matchPermissionRule(policy.rules, action, resource);
    case "override":
      return (
        matchPermissionRule(policy.next, action, resource) ??
        evaluatePolicyRule(policy.base, action, resource)
      );
    case "fallback": {
      const primary = evaluatePolicyRule(policy.base, action, resource);
      if (primary !== undefined && primary.effect !== "ask") {
        return primary;
      }
      return evaluatePolicyRule(policy.secondary, action, resource) ?? primary;
    }
  }
}

export function evaluatePermissionPolicy(
  policy: PermissionPolicy,
  action: string,
  resource: string,
): PermissionRule {
  return (
    evaluatePolicyRule(policy, action, resource) ?? {
      action,
      resource: "*",
      effect: "ask",
    }
  );
}

export function evaluatePermissionPolicyAll(
  policy: PermissionPolicy,
  action: string,
  resources: readonly string[],
): PermissionEffect {
  const effects = resources.map((resource) => evaluatePermissionPolicy(policy, action, resource).effect);
  if (effects.includes("deny")) {
    return "deny";
  }
  if (effects.includes("ask")) {
    return "ask";
  }
  return "allow";
}

function isUniversalPermissionPattern(pattern: string): boolean {
  return /^\*+(?: \*)?$/.test(pattern);
}

function foldReachableEffects(
  initial: ReadonlySet<PermissionEffect>,
  rules: readonly PermissionRule[],
  action: string,
): Set<PermissionEffect> {
  const reachable = new Set<PermissionEffect>(initial);
  for (const rule of rules) {
    if (!matchesPermissionAction(rule.action, action)) {
      continue;
    }
    if (isUniversalPermissionPattern(rule.resource)) {
      reachable.clear();
      reachable.add(rule.effect);
      continue;
    }
    reachable.add(rule.effect);
  }
  return reachable;
}

/** Sound over-approximation of the effects `evaluatePermissionPolicy` can return for `action`. */
export function reachablePermissionEffects(
  policy: PermissionPolicy,
  action: string,
): ReadonlySet<PermissionEffect> {
  switch (policy._tag) {
    case "rules":
      return foldReachableEffects(new Set<PermissionEffect>(["ask"]), policy.rules, action);
    case "override":
      return foldReachableEffects(reachablePermissionEffects(policy.base, action), policy.next, action);
    case "fallback": {
      const base = reachablePermissionEffects(policy.base, action);
      if (!base.has("ask")) {
        return base;
      }
      const result = new Set<PermissionEffect>(base);
      result.delete("ask");
      for (const effect of reachablePermissionEffects(policy.secondary, action)) {
        result.add(effect);
      }
      return result;
    }
  }
}

/** True only when every resource for `action` is denied. */
export function isPermissionActionDenied(policy: PermissionPolicy, action: string): boolean {
  const effects = reachablePermissionEffects(policy, action);
  return effects.size === 1 && effects.has("deny");
}

/** True when any resource for `action` can evaluate to `deny`. */
export function hasPermissionDeny(policy: PermissionPolicy, action: string): boolean {
  return reachablePermissionEffects(policy, action).has("deny");
}

/** Rules matching `action`, ordered for diagnostics; `fallback.secondary` comes first when base can ask. */
export function relevantPermissionRules(
  policy: PermissionPolicy,
  action: string,
): readonly PermissionRule[] {
  switch (policy._tag) {
    case "rules":
      return policy.rules.filter((rule) => matchesPermissionAction(rule.action, action));
    case "override":
      return [
        ...relevantPermissionRules(policy.base, action),
        ...policy.next.filter((rule) => matchesPermissionAction(rule.action, action)),
      ];
    case "fallback": {
      const base = relevantPermissionRules(policy.base, action);
      if (!reachablePermissionEffects(policy.base, action).has("ask")) {
        return base;
      }
      return [...relevantPermissionRules(policy.secondary, action), ...base];
    }
  }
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

export class PermissionEngine {
  private readonly rules: readonly PermissionRule[];
  private readonly basePolicy: PermissionPolicy;
  private readonly cwd: string;
  private readonly autoApprove: boolean;
  private readonly grants: PermissionRule[];
  private readonly pending = new Map<string, PendingEntry>();
  private readonly onGrant: ((rule: PermissionRule) => void) | undefined;
  private readonly onAudit: ((audit: PermissionAudit) => void) | undefined;
  private sink: PermissionEventSink | undefined;
  private closed = false;
  private seq = 0;

  constructor(options: PermissionEngineOptions) {
    this.rules = options.rules;
    this.basePolicy = permissionPolicyFromRules(options.rules);
    this.cwd = options.cwd;
    this.autoApprove = options.autoApprove === true;
    this.grants = options.sessionGrants ?? [];
    this.onGrant = options.onGrant;
    this.onAudit = options.onAudit;
    this.sink = options.sink;
  }

  setEventSink(sink: PermissionEventSink | undefined): void {
    this.sink = sink;
  }

  evaluate(request: PermissionRequest): EvaluatedEffect {
    const effects: EvaluatedEffect[] = request.resources.map((resource) =>
      this.evaluateBaseRule(request.action, resource),
    );

    if (
      request.path !== undefined &&
      EXTERNAL_PATH_ACTIONS.has(request.action) &&
      !isPathWithin(this.cwd, request.path)
    ) {
      const external = evaluatePermissionRules(
        this.rules,
        "external_directory",
        normalizeResource(request.path),
      );
      effects.push({ ...external, reason: external.reason === "rule" ? "external" : external.reason });
    }

    const base = combineEffects(effects);
    if (base.effect !== "ask") {
      return base;
    }
    const grant = this.matchGrants(request);
    if (grant !== undefined) {
      return { effect: "allow", reason: "session", rule: grant };
    }
    return base;
  }

  private evaluateBaseRule(action: string, resource: string): EvaluatedEffect {
    const matched = evaluatePermissionPolicy(this.basePolicy, action, resource);
    if (this.rules.includes(matched)) {
      return { effect: matched.effect, reason: "rule", rule: matched };
    }
    return { effect: "ask", reason: "default" };
  }

  private matchGrants(request: PermissionRequest): PermissionRule | undefined {
    if (this.grants.length === 0) {
      return undefined;
    }
    const policy = permissionPolicyFromRules(this.grants);
    const asking = new Set<string>();
    for (const resource of request.resources) {
      if (evaluatePermissionPolicy(this.basePolicy, request.action, resource).effect === "ask") {
        asking.add(resource);
      }
    }
    if (request.path !== undefined) {
      asking.add(request.path);
    }
    if (asking.size === 0) {
      return undefined;
    }
    let representative: PermissionRule | undefined;
    for (const resource of asking) {
      const rule = evaluatePermissionPolicy(policy, request.action, resource);
      if (!this.grants.includes(rule) || rule.effect !== "allow") {
        return undefined;
      }
      representative ??= rule;
    }
    return representative;
  }

  private addGrants(request: PermissionRequest): void {
    if (request.save === undefined) {
      return;
    }
    for (const pattern of request.save) {
      if (pattern.length === 0) {
        continue;
      }
      const exists = this.grants.some(
        (grant) => grant.action === request.action && grant.resource === pattern,
      );
      if (!exists) {
        const grant: PermissionRule = { action: request.action, resource: pattern, effect: "allow" };
        this.grants.push(grant);
        this.onGrant?.(grant);
      }
    }
  }

  private audit(
    request: PermissionRequest,
    decision: "allow" | "deny",
    approvedBy: PermissionAudit["approvedBy"],
    reason: PermissionReason,
    rule?: PermissionRule,
    message?: string,
  ): void {
    this.onAudit?.({
      at: new Date().toISOString(),
      tool: request.tool,
      action: request.action,
      resources: request.resources,
      decision,
      approvedBy,
      reason,
      ...(rule !== undefined ? { rule } : {}),
      ...(message !== undefined ? { message } : {}),
      ...(request.source !== undefined ? { source: request.source } : {}),
      ...(request.metadata !== undefined ? { metadata: request.metadata } : {}),
    });
  }

  ask(request: PermissionRequest): PermissionAskResult {
    const id = `per_${++this.seq}`;
    if (this.closed) {
      return { id, effect: "deny", outcome: Promise.resolve(this.rejected(request)) };
    }

    const evaluated = this.evaluate(request);
    if (evaluated.effect === "allow") {
      return { id, effect: "allow", outcome: Promise.resolve(this.allowed(request, evaluated)) };
    }
    if (evaluated.effect === "deny") {
      return { id, effect: "deny", outcome: Promise.resolve(this.denied(request, evaluated)) };
    }
    if (this.autoApprove) {
      return { id, effect: "allow", outcome: Promise.resolve(this.autoAllowed(request)) };
    }

    let resolve!: (outcome: PermissionOutcome) => void;
    const outcome = new Promise<PermissionOutcome>((settle) => {
      resolve = settle;
    });
    this.pending.set(id, { request, resolve });
    this.sink?.request({
      id,
      tool: request.tool,
      action: request.action,
      resources: request.resources,
      ...(request.save !== undefined ? { save: request.save } : {}),
    });
    return { id, effect: "ask", outcome };
  }

  reply(id: string, reply: PermissionReply, message?: string): PermissionReplyResult {
    const current = this.pending.get(id);
    if (current === undefined) {
      return { ok: false, canceledPendingIds: [], releasedPendingIds: [] };
    }
    this.pending.delete(id);

    if (reply === "reject") {
      current.resolve(this.rejected(current.request, message));
      this.emitResult(id, current.request, "reject", false, message);
      return {
        ok: true,
        canceledPendingIds: this.rejectPending(message),
        releasedPendingIds: [],
      };
    }

    if (reply === "once") {
      current.resolve(this.userAllowed(current.request));
      this.emitResult(id, current.request, "once", true);
      return { ok: true, canceledPendingIds: [], releasedPendingIds: [] };
    }

    this.addGrants(current.request);
    current.resolve(this.userAllowed(current.request));
    this.emitResult(id, current.request, "always", true);
    return { ok: true, canceledPendingIds: [], releasedPendingIds: this.releasePending() };
  }

  listPending(): readonly PendingPermissionRequest[] {
    return Array.from(this.pending, ([id, entry]) => ({ id, request: entry.request }));
  }

  rejectPending(message?: string): string[] {
    const rejected: string[] = [];
    for (const [id, entry] of this.pending) {
      this.pending.delete(id);
      entry.resolve(this.rejected(entry.request, message));
      this.emitResult(id, entry.request, "reject", false, message);
      rejected.push(id);
    }
    return rejected;
  }

  close(): void {
    this.closed = true;
    this.rejectPending();
  }

  private emitResult(
    id: string,
    request: PermissionRequest,
    approval: PermissionReply,
    approved: boolean,
    message?: string,
  ): void {
    this.sink?.result({
      id,
      tool: request.tool,
      action: request.action,
      resources: request.resources,
      approval,
      approved,
      ...(message !== undefined ? { message } : {}),
    });
  }

  private releasePending(): string[] {
    const released: string[] = [];
    for (const [id, entry] of this.pending) {
      const evaluated = this.evaluate(entry.request);
      if (evaluated.effect !== "allow") {
        continue;
      }
      this.pending.delete(id);
      entry.resolve(this.allowed(entry.request, evaluated));
      this.emitResult(id, entry.request, "always", true);
      released.push(id);
    }
    return released;
  }

  private allowed(request: PermissionRequest, evaluated: EvaluatedEffect): PermissionOutcome {
    const approvedBy = evaluated.reason === "session" ? "session" : "rule";
    this.audit(request, "allow", approvedBy, evaluated.reason, evaluated.rule);
    return {
      effect: "allow",
      approvedBy,
      reason: evaluated.reason,
      ...(evaluated.rule !== undefined ? { rule: evaluated.rule } : {}),
    };
  }

  private denied(request: PermissionRequest, evaluated: EvaluatedEffect): PermissionOutcome {
    this.audit(request, "deny", "rule", evaluated.reason, evaluated.rule);
    return {
      effect: "deny",
      approvedBy: "rule",
      reason: evaluated.reason,
      ...(evaluated.rule !== undefined ? { rule: evaluated.rule } : {}),
    };
  }

  private autoAllowed(request: PermissionRequest): PermissionOutcome {
    this.audit(request, "allow", "auto", "auto");
    return { effect: "allow", approvedBy: "auto", reason: "auto" };
  }

  private userAllowed(request: PermissionRequest): PermissionOutcome {
    this.audit(request, "allow", "user", "rule");
    return { effect: "allow", approvedBy: "user", reason: "rule" };
  }

  private rejected(request: PermissionRequest, message?: string): PermissionOutcome {
    this.audit(request, "deny", "reject", "rejected", undefined, message);
    return {
      effect: "deny",
      approvedBy: "reject",
      reason: "rejected",
      ...(message !== undefined ? { message } : {}),
    };
  }
}
