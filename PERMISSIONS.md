# Permissions

This document describes the Sapiens permission engine and its layers. The engine
is implemented in `packages/core/src/permissions.ts`; rule types and defaults live
in `packages/config/src/schema.ts`.

The engine is intentionally **not** a separate workspace package. It depends on
`@sapiens/config` (rule types and defaults) and is owned by `@sapiens/core`.
Extract it only if a client/server split (M6) needs a shared service boundary.

## 1. Mental model

Every tool call flows through five layers:

```
config rules (override, last match wins)
        │
        ▼
external-directory check (read/edit path outside cwd)
        │
        ▼
effect lattice: deny > ask > allow
        │
        ▼
session grants (fallback: settle ask only)
        │
        ▼
auto mode (--yes) ──▶ pending registry (ask / reply)
```

The engine never lets a session grant or auto mode override an explicit `deny`.

## 2. Rule model

```ts
interface PermissionRule {
  action: string;   // exact action name or wildcard pattern
  resource: string; // resource or wildcard pattern
  effect: "allow" | "ask" | "deny";
}
```

- **Last matching rule wins.** Rules are evaluated in order; later matches replace
  earlier ones.
- **No match means `ask`.**
- Wildcards: `*` matches any characters (including `/`), `?` matches one character.
- Both `action` and `resource` accept wildcards. Requests always use concrete
  actions; only configured rules may use patterns like `"*"` or `"rea?"`.
- Path actions (`read`, `edit`, `external_directory`) match case-insensitively on
  macOS and Windows (and for Windows-style paths on any host). Other actions,
  including `shell`, stay case-sensitive.
- Paths are matched whole after normalizing `\` to `/`. For path actions, rule
  patterns expand `~`, `~/`, `$HOME`, and `$HOME/` to the home directory.
- A trailing ` *` also matches the resource without arguments: `git status *`
  matches `git status` as well as `git status --short`.

`PermissionAction` is a plain `string`; the engine itself does not enumerate
actions. The agent maps tool names to actions (`bash` → `shell`, `write` →
`edit`, everything else keeps the tool name), so plugins and new tools can emit
new action names without changing the engine.

Defaults (`DEFAULT_PERMISSIONS`) allow everything (`*` on `*`) and then ask for
`.env` reads:

```ts
[
  { action: "*", resource: "*", effect: "allow" },
  { action: "external_directory", resource: "*", effect: "ask" },
  { action: "read", resource: "*.env", effect: "ask" },
  { action: "read", resource: "*.env.*", effect: "ask" },
  { action: "read", resource: "*.env.example", effect: "allow" },
]
```

The `external_directory` default comes after the catch-all allow so it wins by
last-match-wins, making any path outside `cwd` ask. Config rules appended later
can flip specific external paths to `allow` or `deny`. Because rules are matched
in order, a broad `*`/`*` rule alone would otherwise allow external paths.
Sensitive paths are expressed as ordinary default rules rather than hard-coded
checks.

Config layers are merged by appending rule lists in this order:

1. Defaults
2. Global config
3. Project config
4. Env (`SAPIENS_PERMISSIONS`)
5. CLI flags (when the layer defines rules)

A separate ordered `policies` list (`{ action, resource, effect }` with effect
`allow` or `deny`) is layered the same way and reserved for a hard-deny layer;
`createNoopPolicyEngine` currently ignores it (see section 13).

## 3. Policy layer

`PermissionPolicy` is a small algebra for composing rule sets.

```ts
type PermissionPolicy =
  | { _tag: "rules"; rules: readonly PermissionRule[] }
  | { _tag: "override"; base: PermissionPolicy; next: readonly PermissionRule[] }
  | { _tag: "fallback"; base: PermissionPolicy; secondary: PermissionPolicy };
```

Core operations:

| Function | Meaning |
| --- | --- |
| `permissionPolicyFromRules(...rulesets)` | Flatten ordered rule sets. |
| `permissionPolicyOverride(base, ...rulesets)` | Append last-match-wins layers. |
| `permissionPolicyFallback(base, secondary)` | Let `secondary` settle an `ask`; `allow`/`deny` from `base` win. |
| `evaluatePermissionPolicy(policy, action, resource)` | Return the matched rule (or a synthetic `ask`). |
| `evaluatePermissionPolicyAll(policy, action, resources)` | Combine resources under `deny > ask > allow`. |
| `reachablePermissionEffects(policy, action)` | Sound over-approximation of possible effects. |
| `isPermissionActionDenied(policy, action)` | True only when every resource is denied. |
| `hasPermissionDeny(policy, action)` | True when any resource can be denied. |
| `relevantPermissionRules(policy, action)` | Matching rules in precedence order, for diagnostics. |

The engine builds its base policy from the merged config rule list and applies
grants as a fallback at the combined-effect level (see section 6).

## 4. Request layer

```ts
interface PermissionRequest {
  tool: string;
  action: PermissionAction;
  resources: readonly string[];
  path?: string;
  save?: readonly string[];
  metadata?: Readonly<Record<string, unknown>>;
  source?: { type: "tool"; id: string; messageID?: string };
}
```

- `resources` is the canonical list. File tools emit one path; `bash` emits one
  entry per scanned subcommand (plus nested substitutions).
- `path` is the resolved file path when the tool declares one. It drives the
  `external_directory` check for `read` and `edit`.
- `save` holds patterns an `always` approval may store. If missing or empty,
  `always` stores nothing.
- `source.messageID` groups requests from one `runAgent` call for auditing; the
  agent generates one batch id per call.
- `metadata` and `source` are copied into the audit record.

### Request building (`packages/core/src/agent.ts`)

| Tool | Action | Resources | `save` |
| --- | --- | --- | --- |
| `read`, `glob`, `grep` | same | resolved path | none |
| `edit`, `write` | `edit` | resolved path | parent dir `dir/*` (or the file at a root) |
| `bash` | `shell` | scanner split (see below) | none |
| `webfetch` | `webfetch` | URL | origin and `origin/*` |

Tools that declare a path parameter also emit `path`; the agent resolves it
against `cwd`, which drives the `external_directory` check. `read` and `edit`
paths therefore gate external access.

The shell split is best-effort and quote-aware. It splits on top-level `;`,
newlines, `&&`, `||`, `|`, and background `&`, keeping separators inside single
or double quotes literal and preserving redirections such as `2>&1` and `&>`.
Command substitutions (`$(...)` and backticks) remain part of the surrounding
resource, but the commands inside them are scanned recursively and emitted as
additional resources so rules can match them. Heredoc bodies are treated as
opaque, and `#` comments are ignored. If nothing splits, the whole command is the
single resource.

## 5. Decision pipeline

`PermissionEngine.evaluate(request)` returns an internal effect:

1. Evaluate each resource against the config policy.
2. If the action is a path action (`read`, `edit`), a `path` is present, and that
   path is outside `cwd`, evaluate the `external_directory` rules for that path
   and add the result. The defaults provide an `external_directory` `ask` rule;
   with no matching rule the result is still `ask`.
3. Combine all effects with `deny > ask > allow`.
4. If the result is still `ask`, try session grants (section 6).

There are no hard-coded sensitive-path checks in the engine. Sensitive files are
handled by default rules such as `read *.env` → `ask`, which users can override
like any other rule.

## 6. Session grants

Grants are ordinary allow rules created from a request's `save` patterns:

```ts
{ action: request.action, resource: pattern, effect: "allow" }
```

Semantics:

- **Session-scoped, persisted.** Each `always` saves an `approval` record to the
  session JSONL through `onGrant`; reopening a session reloads them with
  `readSessionApprovals`. `/new` starts a fresh session, so it starts with no
  grants; `/fork` copies the source session's grants into the branch it creates.
  Nothing is written to global or project config.
- **Fallback only.** Grants are consulted only when the accumulated effect is
  `ask`. They never override an explicit `allow` or `deny`.
- **All asking resources must be covered.** A grant must match every resource that
  asks, plus `path` when present. A partial match leaves the request at `ask`.
- **`always` releases matching pending requests.** After saving grants, the engine
  re-evaluates queued requests and resolves the ones now allowed.

Example save patterns produced by the agent:

- edit outside the workspace: `/tmp/project/*`
- webfetch: `https://example.com`, `https://example.com/*`
- shell: none (no broad command grant by default)

## 7. Pending request registry

The engine owns request ids and pending outcomes.

```ts
const asked = engine.ask(request);
// asked = { id, effect, outcome: Promise<PermissionOutcome> }
```

- `ask()` evaluates the request. `allow`/`deny` (and auto mode) resolve
  immediately. `ask` registers a pending entry and emits `permission.request`.
- `reply(id, choice, message?)` resolves a pending request:
  - `once` → allow, approved by the user.
  - `always` → allow, save grants, release newly allowed pending requests.
  - `reject` → deny, then reject every other pending request; an optional
    `message` is carried on the outcome, audit record, and event.
- `listPending()` returns `{ id, request }` entries.
- `rejectPending(message?)` rejects everything without closing the engine (used on
  abort).
- `close()` rejects everything and marks the engine closed; later `ask()` calls
  fail closed with a deny.

Request ids use the form `per_<n>` and are only unique within one engine
instance, which is one session.

## 8. Outcomes and audit

```ts
interface PermissionOutcome {
  effect: "allow" | "deny";
  approvedBy: "rule" | "session" | "auto" | "user" | "reject";
  reason: "rule" | "default" | "external" | "session" | "auto" | "rejected";
  rule?: PermissionRule;
  message?: string;
}
```

Audit records are appended to the session JSONL:

```ts
interface PermissionAudit {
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
```

## 9. Events

The engine emits events through an injected sink (or `setEventSink`):

```ts
engine.setEventSink({
  request: (event) => events.emit("permission.request", event),
  result: (event) => events.emit("permission.result", event),
});
```

- `permission.request` fires when a pending request is created. It includes
  `id`, `tool`, `action`, `resources`, and optional `save`.
- `permission.result` fires on `reply`, reject-all, release-on-always, and
  `rejectPending`. It includes `id`, `approval`, `approved`, and an optional
  `message`.
- Immediate `allow`, rule `deny`, and auto approvals do not emit events.

The agent sets a sink for every run and clears it in `finally`. An abort listener
calls `rejectPending()` so no promise leaks.

## 10. Auto mode

`autoApprove` (CLI `--yes`) is applied after evaluation:

- If the effect is `ask`, the engine returns `allow` with `approvedBy: "auto"`.
- If the effect is `deny`, the deny stands.

This includes asks caused by external directories and default sensitive-file
rules. There is no separate unattended rule set yet.

## 11. API reference

```ts
import {
  PermissionEngine,
  evaluatePermissionPolicy,
  evaluatePermissionPolicyAll,
  evaluatePermissionRules,
  permissionPolicyFallback,
  permissionPolicyFromRules,
  permissionPolicyOverride,
  reachablePermissionEffects,
  isPermissionActionDenied,
  hasPermissionDeny,
  relevantPermissionRules,
  matchesPermissionAction,
  matchesPermissionResource,
  pathActionIgnoresCase,
  isPathWithin,
} from "@sapiens/core";
```

Engine options:

```ts
interface PermissionEngineOptions {
  rules: readonly PermissionRule[];
  cwd: string;
  autoApprove?: boolean;
  sessionGrants?: PermissionRule[];
  onGrant?: (rule: PermissionRule) => void;
  onAudit?: (audit: PermissionAudit) => void;
  sink?: PermissionEventSink;
}
```

### Headless

Headless runs have no UI to answer requests. The agent still calls `ask`, then
immediately replies `reject` when the effect is `ask`, so unattended runs fail
closed unless `autoApprove` (CLI `--yes`) is set.

### Event-driven (TUI / future clients)

```ts
const asked = engine.ask(request);
if (asked.effect === "ask") {
  // UI received permission.request { id, ... } and later:
  engine.reply(asked.id, "always");
  // or, with feedback the agent surfaces as a tool error:
  // engine.reply(asked.id, "reject", "Use the project's build script instead.");
}
const outcome = await asked.outcome;
```

The TUI exposes `controller.replyPermission(id, choice, message?)`; the modal
lists the resources and the `always` save scope.

## 12. File map

| Path | Responsibility |
| --- | --- |
| `packages/core/src/permissions.ts` | Policy algebra, matching, engine, registry, audit, events. |
| `packages/core/src/agent.ts` | Request building, shell scanner, save patterns, interactive/abort wiring. |
| `packages/core/src/policies.ts` | `PolicyEngine` seam and no-op implementation over `policies`. |
| `packages/config/src/schema.ts` | Rule and policy schemas, action/effect types, defaults. |
| `packages/core/src/events.ts` | `permission.request` / `permission.result` payloads. |
| `packages/core/src/session.ts` | Permission audit and `approval` records in JSONL. |
| `packages/cli/src/main.ts` | Headless run exit status on denial. |
| `packages/cli/src/render.ts` | Plain `[permission]` lines. |
| `packages/cli/src/session.ts` | TUI controller, `replyPermission`, session grants, session close. |
| `packages/tui/src/app.tsx` | Permission modal wiring, event-driven reply queue. |
| `packages/tui/src/permission.tsx` | Permission modal presentation and keyboard handling. |
| `packages/tui/src/types.ts` | TUI permission request/choice/controller types. |
| `packages/core/test/permissions.test.ts` | Rules, policy, requests, registry, audit, auto. |
| `packages/core/test/agent.test.ts` | Approval flow and fail-closed behavior. |

## 13. Comparison with opencode

Reference: opencode `dev` (`packages/core/src/permission.ts`,
`permission/policy.ts`, `permission/saved.ts`, `packages/schema/src/permission.ts`)
and its published permissions documentation. Sapiens adopted the core model and
is deliberately narrower.

### Shared semantics

- Ordered `{ action, resource, effect }` rules; last match wins; no match asks.
- `*` matches any characters (including `/`), `?` matches one character.
- `read`/`edit`/`external_directory` match case-insensitively on macOS/Windows.
- Multiple resources combine as `deny > ask > allow`.
- Policy composition with override and fallback; fallback can settle `ask` but
  never overrides `allow` or `deny`.
- Requests carry `resources`, tool-supplied `save`, `metadata`, and `source`.
- Pending requests have ids and support `once` / `always` / `reject`.
- `always` saves the proposed patterns and releases pending requests they allow.
- `reject` rejects all pending requests; `close` rejects everything and fails
  later asks closed.
- New asks after close fail closed with a deny.

### Differences

| Area | Sapiens | opencode |
| --- | --- | --- |
| Config model | `permissions` array plus a `policies` hard-deny layer (no-op today). | `permissions` array plus per-agent `agents.<id>.permissions` and a separate `policies` hard-deny layer. |
| Rule layering | Defaults → global → project → env → flags (permissions and policies). | Defaults → global → project → agent (and organization/Console policies). |
| Action names | Strings; agent emits `read`, `edit`, `shell`, `glob`, `grep`, `webfetch`, `todo`, `external_directory`. | `read`, `edit`, `glob`, `grep`, `shell`, `subagent`, `skill`, `question`, `webfetch`, `websearch`, `generate_image`, `external_directory`, `execute`, and MCP actions. |
| Action type | `PermissionAction` is `string`, so tools and plugins can emit new actions. | Actions are strings, so plugins can define more. |
| Trailing ` *` | Optional: a trailing ` *` also matches the command without arguments. | Optional: a trailing ` *` also matches the command without arguments. |
| Request shape | `tool`, `action`, `resources[]`, `path?`, `save?`, `metadata?`, `source?`. | `sessionID`, `action`, `resources[]`, `save?`, `metadata?`, `source?`; no `tool`/`path` fields. |
| Session identity | One engine per session; requests do not carry `sessionID`. | Requests carry `sessionID`; one service handles all sessions. |
| Pending API | `ask`, `reply`, `listPending`, `rejectPending`, `close`. | `ask`, `assert`, `assertNotDenied`, `allows`, `reply`, `get`, `forSession`, `list`, `nested`, `close`. |
| Reject scope | Every pending request in the engine (per session). | Source: same session + same `source.messageID`; the published docs describe every pending request in the session. |
| Reject feedback | `reply`/`rejectPending` accept a `message`, carried on the outcome, audit, and event and surfaced as a tool error. | `reply` can carry a `message`, surfaced as `CorrectedError`. |
| Grant lifetime | Durable per session: `approval` JSONL records reload when the session reopens; `/new` starts empty. | Durable, project-scoped allow rules stored in SQLite (`permission` table). |
| Grant scope | Only when the request is still `ask`; must cover every asking resource. | Same fallback semantics, project-wide. |
| Saved patterns | edit→parent `dir/*`, webfetch→origin and `origin/*`, shell→none. | Tool-proposed; shell may save command prefixes, some tools propose `*`. |
| Auto mode | `autoApprove` (`--yes`) turns `ask` into `allow`, never overrides `deny`. | `Unattended` rules settle asks when nobody is present; unattended requests without a matching allow are denied. |
| Plugin hooks | None. | A `permission` / `evaluate` hook can change the effect and message. |
| Event names | `permission.request`, `permission.result` (includes `approved`). | `permission.asked`, `permission.replied` (ephemeral bus events). |
| Audit | Explicit audit records with matched rule, source, and metadata written to session JSONL. | No permission audit type in the engine; clients consume events and storage separately. |
| Shell analysis | Quote-aware split on `&&`, `||`, `;`, `|`, background `&`, plus redirections, comments, heredoc bodies, and nested `$(...)`/backtick commands. No directory inference. | Full Bash/Zsh/sh/PowerShell scanner, subcommands and `cd` targets, unverifiable-command handling. |
| Shell saves | Never saved (`shell` → no `save`). | Scanner proposes command prefixes for `always`. |
| External paths | Path actions (`read`, `edit`) with a `path` outside `cwd` consult `external_directory`; the default rule asks and config can override it. Shell paths are not inferred. | `external_directory` runs before `read`/`edit`/`write`/`patch` and for shell cwd/targets; default allows external, but users can add `ask`/`deny`. |
| Sensitive paths | Expressed as default rules such as `read *.env` → `ask`; no hard-coded sensitive list. | Expressed as default rules such as `read *.env` → `ask`; no hard-coded sensitive list. |
| Home expansion | Path-action config patterns expand `~`, `~/`, `$HOME`, `$HOME/`. | Path-action config patterns expand `~`, `~/`, `$HOME`, `$HOME/`. |
| Default posture | Base allows `*`; asks `.env` reads and external paths via a default `external_directory` rule. | Base allows `*`; asks `.env` reads; shipped agents append role-specific policies. |
| IDs | `per_<n>`, unique per engine/session. | `per_` + ascending id. |
| Errors | Engine returns an outcome; the agent converts deny to a tool error string. | Typed `DeclinedError`, `CorrectedError`, `BlockedError`. |
| Clients | CLI `run`, TUI, JSON/plain renderers. | CLI, TUI, ACP, and a client/server protocol. |

### Not implemented in Sapiens (deferred)

- Durable, project-scoped saved approvals (grants persist per session only).
- An active `policies` hard-deny engine (`createNoopPolicyEngine` ignores them),
  unattended rule sets, and organization policies.
- Plugin permission-evaluate hooks.
- Per-agent and per-session rule sets.
- Full shell scanner, directory inference, and unverifiable-command handling.
- `assert`, `allows`, `assertNotDenied`, `scopedRules`, and nested-call mapping.
- Typed permission errors (`CorrectedError`); Sapiens carries a plain `message`.
- Subagent, skill, question, web search, image, execute, and MCP actions.
- ACP and multi-client server permissions.

### Practical impact

- Sapiens mirrors opencode's default posture: everything is allowed except
  `.env` reads, and external paths ask because the defaults include an
  `external_directory` ask rule.
- Sapiens now gates external **reads** through `external_directory`, expands
  `~`/`$HOME` in path patterns, and persists approvals within a session.
- opencode remains more capable for shell-heavy workflows because of its scanner
  and project-wide durable approvals; Sapiens is more predictable and easier to
  audit.
