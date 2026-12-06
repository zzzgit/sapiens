# Sapiens: A Green Paper

> Status: **DRAFT / discussion document**. This is a green paper, not a spec. Its
> purpose is to surface decisions and tradeoffs before implementation. Feedback
> welcome; sections marked **OPEN** need a call.
>
> Name: **sapiens** (working name). Goal: a TypeScript coding agent that mimics
> [opencode](https://opencode.ai).

## Decision Log

Status legend: **Confirmed** = chosen by the user; **Proposed** = an author
default awaiting ratification; **Open** = undecided (see Section 17). **Rule: any
new author default is written as Proposed and must be ratified before it reads
as settled.** All rows below are currently Confirmed.

| Area | Decision | Status |
| --- | --- | --- |
| Name | `sapiens` (working name) | Confirmed |
| Language/runtime | TypeScript on Bun | Confirmed |
| Providers | Vercel AI SDK | Confirmed |
| v1 scope | Headless CLI + interactive TUI | Confirmed |
| Extensibility | Core tools only; MCP/subagents/skills/plugins post-v1 | Confirmed |
| TUI stack | OpenTUI rendered with Solid.js | Confirmed |
| Screen mode | Normal TUI uses OpenTUI's default `alternate-screen` | Confirmed |
| Scrollback | Alt-screen transcript in an internal scrollbox; hybrid commit-on-complete is the post-v1 mini mode | Confirmed |
| Large output | Cards + modal pager | Confirmed |
| TUI prefs | Separate `~/.config/sapiens/tui.json` | Confirmed |
| Themes | Built-in light/dark + `auto` | Confirmed |
| Default permissions | opencode-style base allow `*`; `.env` reads and external paths ask | Changed |
| Auto mode | opencode semantics; `deny` always wins | Confirmed |
| Grant scope | `once` / `always`; persisted per session JSONL | Changed |
| Prompt reject | Rejects the current + other pending requests | Confirmed |
| Loop budget | 25 steps, then pause and ask | Confirmed |
| Tool concurrency | Parallel reads, serialized mutations | Confirmed |
| Steering | Deferred to post-v1 | Confirmed |
| Queue / follow-up | Post-v1: inject input sent mid-turn at the next step boundary, without interrupting the step | Confirmed |
| Non-goals | No Windows-first, web UI, cloud sync, multi-agent | Confirmed |
| Process model | Single process in v1; daemon planned | Confirmed |
| Packages | Bun workspace: core/tools/providers/config/cli/tui | Confirmed |
| Architecture | Typed EventBus; front-ends are view-only | Confirmed |
| Loop mechanics | AI SDK multi-step first; manual loop later | Confirmed |
| Context policy | Compact at ~85% of window | Confirmed |
| Loop guard | Doom loop at 3 identical tool+args | Confirmed |
| Error semantics | Denials/failures returned as tool results | Confirmed |
| v1 tools | read/write/edit/bash/glob/grep/webfetch/todo | Confirmed |
| Provider adapters | anthropic/openai/google + openai-compatible | Confirmed |
| Model registry | Bundled, overridable `models.json` | Confirmed |
| Sessions | User-global JSONL store | Confirmed |
| Compaction | LLM summary; keep tool pairs | Confirmed |
| Repo map | None at startup | Confirmed |
| Config | Layered JSONC files/env, zod-validated | Confirmed |
| CLI surface | `sapiens run` flag set | Confirmed |
| TUI interaction | Layout, keys, slash commands, size caps | Confirmed |
| Theme internals | Detection, semantic tokens, precedence, dark fallback | Confirmed |
| Permission internals | opencode-style ordered rule engine, audit | Confirmed |
| Bash guard | Approvals only; no extra built-in deny list | Confirmed |
| Budgets | Cost/time off by default | Confirmed |
| Extra tools | `patch` and `task` deferred to v2 | Confirmed |
| Default model | First configured provider; prompt if multiple | Confirmed |
| Machine output | NDJSON events; minimal 0/1 exit codes | Confirmed |
| Compaction detail | Preserve paths, decisions, tests, open tasks | Confirmed |
| Retention | Keep sessions forever | Confirmed |
| Snapshot format | JSONL event parts (opencode-like) | Confirmed |
| Mini mode | Post-v1 `sapiens mini`; split-footer main screen with commit-on-complete | Confirmed |
| Pager keys | Reuse transcript keymap | Confirmed |
| Sandbox timing | Landed M4.5, then removed; reintroduction post-v1 | Changed |
| TUI readability | M4.6: dedupe assistant heading, OpenCode indentation, panel tool cards, right sidebar | Confirmed |
| TUI parity | M4.7–M4.10 + `/new`: split borders, collapsed tools, modified-file and todo sidebar sections, in-place session restart | Confirmed |
| Ops | Logging, tracing, test strategy | Confirmed |
| Roadmap | M0–M6 | Confirmed |

## 1. Vision & Goals

Build a terminal-native coding agent that can read a repo, edit files, run
commands, and iterate on tasks with an LLM, driven by a small, composable core.

Goals:

- **Tool-driven agent loop** with streaming output and multi-step tool use.
- **Interactive TUI** as the primary experience: streaming transcript, tool
  cards, inline permission prompts, and slash commands.
- **Headless CLI** for scripting and CI (`run`), sharing the same core.
- **Provider-agnostic** via the Vercel AI SDK (Anthropic, OpenAI, Google, and
  OpenAI-compatible endpoints).
- **Safe by default**: every side-effecting tool passes a permission gate.
- **Composable core** shared by the TUI, headless CLI, and future clients/server.
- **Bun-native** developer experience: fast startup, built-in test runner,
  TypeScript with no build step for local dev.

## 2. Non-goals (v1)

- Training, hosting, or proxying models.
- IDE plugins, web UI, cloud sync, team/org features.
- MCP, subagents, custom commands, skills, plugins (see roadmap; architecture
  should not preclude them).
- Multi-agent orchestration.
- Windows-first support (best-effort only).

## 3. Personas & Use Cases

- **Developer in a terminal**: "fix the failing test", "add a flag to this CLI",
  "explain this module", "refactor this file" — via the interactive TUI.
- **CI / scripting**: non-interactive `run` with `--yes`, machine-readable output.
- **Agent tinkerer**: swap providers/models, tweak permissions and prompts.

Core flow: `prompt -> plan/act loop -> tool calls -> verification -> summary`.

## 4. Architecture Overview

Layers. **v1 runs as a single process, by decision — not permanently.** The
roadmap (M6) replaces this with a client/server split; the EventBus and
view-only front-ends exist so the core can move behind a protocol without
rewriting UI code.

```
 tui ─┐
      ├─▶  core (agent loop, session, permissions)  ──▶  EventBus
 cli ─┘         │
                ├──▶  tools (read, write, edit, bash, glob, grep, webfetch, todo)
                ├──▶  providers (AI SDK adapters + model registry)
                └──▶  config (layered, zod-validated)
```

Both front-ends are **views over the same core**: they emit user input and
subscribe to typed events. No agent/business logic lives in a renderer, which
keeps a later client/server split straightforward.

Bun workspace (confirmed):

```
packages/
  core/        # agent loop, session store, permission engine, prompt builder, EventBus
  tools/       # tool definitions + implementations
  providers/   # AI SDK wiring, model registry, capability metadata
  config/      # schema + loaders
  cli/         # arg parsing, headless run, plain streaming renderer
  tui/         # OpenTUI + Solid.js terminal UI (view layer over core events)
```

Seams for the future: an `EventBus` emits typed events (`text.delta`,
`tool.start`, `tool.end`, `permission.request`, `usage`, `error`); the TUI and CLI
subscribe today, a server can subscribe later. The workspace layout and the
EventBus are **confirmed for v1**; the single-process deployment is explicitly
temporary.

## 5. Agent Loop

**Turn vs. step.** A *turn* is one user prompt driven to completion; a *step* is
one model call. A step may contain text, reasoning, and N tool calls whose
results feed the next step.

Mechanics:

- Build the system prompt (role, environment, tool guidance, permission
  summary, and `AGENTS.md` project instructions from `cwd` up to the git root).
  No repo map is injected at startup.
- Start on the AI SDK's **built-in multi-step mode**, using its step and stop
  hooks for budgets, compaction, and loop detection. **Refactor to a manual
  outer loop only if** those hooks prove insufficient for step-level control.
  (Decision: built-in first, manual later.)
- Each tool `execute` is async and consults the **permission engine** before
  running (Section 13).
- Emit typed events per step: `step.start`, `text.delta`, `reasoning.delta`,
  `tool.start`, `permission.request`, `tool.end`, `usage`, `step.finish`,
  `turn.finish`.

Stop conditions (configurable):

| Condition | Default | Behavior |
| --- | --- | --- |
| No tool calls / natural stop | — | End turn successfully |
| Step count | 25 | Pause, summarize, ask "continue?" |
| Context usage | ~85% of window | Compact, then continue |
| Cost / wall clock | off | Pause and report |
| Abort (Ctrl-C) | — | Abort stream + kill tool process group |
| Doom loop (same tool+args x3) | on | Stop and ask the user |

- **Tool ordering**: read-only tools run in parallel; side-effecting tools are
  serialized through one queue so permission prompts and mutations never
  interleave.
- **Errors**: transient provider errors retry with backoff; tool failures return
  structured `tool-result` errors; a permission denial returns a "denied" tool
  result (the model adapts) rather than aborting the turn; fatal auth/config
  errors abort with an actionable message.
- **Interruption**: Ctrl-C aborts cleanly and persists partial state. The
  interrupted prompt stays in history, and any message waiting to be injected
  is restored to the composer instead of being sent automatically. Mid-turn
  steering is deferred to post-v1 (input queues until the turn ends). Queue /
  follow-up is the post-v1 injection feature: input accepted while a turn runs
  is delivered at the next step boundary, after the current step and its tool
  calls finish, rather than interrupting the current step.

Message model (mirrors opencode's "parts"):

- `text`, `reasoning`, `tool-call`, `tool-result`, `usage`, `error`.
- Stored as ordered parts per message so clients can render incrementally and
  sessions can be replayed.

**Budget defaults (confirmed):** cost and wall-clock budgets are **off**; the
25-step pause and the ~85% compaction threshold are the only automatic limits.
At the step limit the turn pauses with a summary and asks the user to continue or
stop.

## 6. Tool System (v1 core)

| Tool       | Purpose                                   | Side effects | Permission |
| ---------- | ----------------------------------------- | ------------ | ---------- |
| `read`     | Read file with line numbers, offset/limit | no           | allow (`.env` asks; external asks) |
| `glob`     | Find files by pattern                     | no           | allow      |
| `grep`     | Ripgrep content search                    | no           | allow      |
| `bash`     | Run a shell command                       | yes          | allow by default; gate with rules (§13) |
| `write`    | Create/overwrite a file                   | yes          | allow in workspace, ask out |
| `edit`     | Exact-string replace in a file            | yes          | allow in workspace, ask out |
| `webfetch` | Fetch a URL as markdown                   | network      | allow by default; gate with rules |
| `todo`     | Track session tasks                       | session      | allow      |

Each tool: name, description, zod input schema, `execute`, and metadata
(`readOnly`, `needsPermission`, `pathParams`). Tools are plain functions; no
agent-specific global state.

`patch` (unified diff) and `task` (subagent delegation) are **deferred to v2**;
v1 ships the eight tools above. `edit` covers in-place changes for now.

## 7. Provider Abstraction

- Use the AI SDK as the single provider interface.
- Adapters for `@ai-sdk/anthropic`, `@ai-sdk/openai`, `@ai-sdk/google`.
- A generic `openai-compatible` adapter for local/custom endpoints (baseURL,
  headers, key).
- **Model registry**: id, provider, context window, supports tools/vision,
  pricing, default. Used for budgeting, compaction thresholds, and cost display.
- Normalize usage (input/output/cached tokens) and map provider errors to a
  common taxonomy (auth, rate-limit, context-overflow, network).

**Default model (confirmed):** use the first configured provider; if more than
one is configured, prompt the user once and persist the choice. The bundled
`models.json` is curated and user-overridable.

## 8. Session & Context Management

- **Persistence**: JSONL per session under
  `~/.local/share/sapiens/sessions/<id>.jsonl` (user-global). Append-only,
  replayable. Sessions can contain repo content, so treat them as local-only
  data and never sync them.
- **Resume**: `--session <id>` or `--continue` for the latest.
- **Compaction**: when estimated tokens reach ~85% of the model window, use the
  **model** to summarize older turns into a synthetic message, keeping recent
  turns and tool pairs intact. Preserve file paths, decisions, tests run, and
  open tasks in the summary.
- **Pruning**: drop large tool outputs (e.g. huge file reads) behind references
  where possible.
- **Context injection**: **none** at startup (decision). The agent orients
  itself with `glob`, `grep`, and `read` rather than a prebuilt repo map.
- **Retention**: keep sessions forever; no automatic pruning. Users delete them
  manually.

## 9. Configuration

Layered, later-wins:

1. Defaults (code)
2. Global `~/.config/sapiens/config.jsonc`
3. Project `sapiens.jsonc`
4. Env vars (`SAPIENS_*`, provider keys like `ANTHROPIC_API_KEY`)
5. CLI flags

Schema (zod) sketch:

```jsonc
{
  "model": "anthropic/claude-sonnet-4",
  "provider": { "openai-compatible": { "baseURL": "..." } },
  "permissions": [
    { "action": "*", "resource": "*", "effect": "allow" },
    { "action": "read", "resource": "*.env", "effect": "ask" },
    { "action": "read", "resource": "*.env.example", "effect": "allow" },
    { "action": "external_directory", "resource": "~/scratch/*", "effect": "ask" },
    { "action": "shell", "resource": "git push --force *", "effect": "deny" }
  ],
  "policies": [{ "action": "shell", "resource": "sudo *", "effect": "deny" }],
  "limits": { "maxSteps": 25, "maxTokens": 200000 },
  "tools": { "webfetch": true }
}
```

`permissions` is an ordered rule list: **last matching rule wins**, and with no
match the engine asks. Both `action` and `resource` accept `*` (any characters,
including `/`) and `?` (one character); a trailing ` *` also matches the
argument-less form, and path-action patterns expand `~`, `~/`, `$HOME`, and
`$HOME/`. Path actions (`read`, `edit`, `external_directory`) match
case-insensitively on macOS and Windows. Defaults, global config, project config,
env (`SAPIENS_PERMISSIONS`), and CLI flags are appended as `override` layers in
that order. Defaults include an `external_directory` `ask` rule after the
catch-all allow, so a `read`/`edit` path outside `cwd` asks; the `~/scratch/*`
entry narrows that to one subtree and is the place to set `allow` or `deny`.
`policies` is an ordered `allow`/`deny` list layered the same way; a no-op
`PolicyEngine` seam exists but nothing enforces it yet. Invalid config fails
fast with a readable error.

Session grants are a separate `fallback` policy: tool-supplied `save` patterns
settle an `ask` but never override an `allow` or `deny`. Grants persist as
`approval` records in the session JSONL and reload when the session reopens.

**UI state is separate.** Ephemeral TUI preferences (theme, reduced motion, mouse)
live in `~/.config/sapiens/tui.json`, not the behavior config, so interactive
toggles never churn `config.jsonc`. A project may set UI *defaults* via an
optional `tui` key in `sapiens.jsonc`; the user's persisted `tui.json` overrides
project defaults, and CLI flags override both.

## 10. Interfaces

Both front-ends share the core; the TUI is the default when a TTY is attached.

### 10.1 Interactive TUI (default)

Launched with `sapiens` (or `sapiens tui`). See Section 11 for design.

### 10.2 Headless CLI (`run`)

```
sapiens run "<prompt>" [--model M] [--provider P] [--yes] [--json]
                       [--session ID | --continue] [--cwd DIR] [--debug]
```

- Streams assistant text and compact tool activity to stderr; final answer to
  stdout.
- `--json` emits NDJSON events mirroring the EventBus (`step.*`, `tool.*`,
  `text.delta`, `usage`, `error`) for scripting/CI.
- Non-interactive without `--yes`: permission prompts fall back to deny (or fail
  fast); document clearly.
- `--no-tui` / non-TTY: plain streaming renderer instead of the TUI.

**Later:** client/server protocol so the TUI and other clients connect to a
daemon.

**Exit codes (confirmed):** `0` success, `1` any failure (including denied,
aborted, or limit-reached). `--json` consumers should read events for detail.

## 11. Terminal UI (TUI)

The primary experience: an interactive terminal app rendered on the terminal's
alternate screen, streaming the agent's work with minimal friction while keeping
scrolling, search, and copy/paste inside the app.

### 11.1 Framework

Decision: **OpenTUI** rendered with **Solid.js**. OpenTUI supplies the terminal
renderer and widget primitives (boxes, text, inputs, scrollback); Solid's
fine-grained reactivity maps cleanly onto token-by-token streaming — a delta
updates only the affected signal-driven nodes. Rejected: Ink (React
reconciliation is heavier for long streaming transcripts) and neo-blessed
(imperative, less maintained). Keep a thin renderer boundary so `core` stays
front-end agnostic.

### 11.2 Layout

```
   … transcript viewport (internal scrollbox, alternate screen) …
┌ live region ───────────────────────────────────────────────────────────┐
│ status: model · provider · session · branch · tokens/cost              │
│   ▸ assistant text (markdown, streaming)                               │
│   ▸ tool card: #  bash  git status · 120ms   [expand ▸]                │
│   ▸ edit card: diff view (collapsed hunks)                             │
│   ▸ input (multiline): > _                                             │
└ hints: Enter send · Shift+Enter newline · Ctrl-C abort · /help ────────┘
```

- **Transcript viewport**: the alternate screen hosts an internal scrollbox;
  finished turns stay in the transcript, and the app owns scrolling, search, and
  copy/paste.
- **Alternate screen**: launch enters the terminal's alternate screen; quitting
  restores the primary buffer, so the user's shell history is untouched.
- **Live region**: the active turn only — status line, streaming text, tool cards,
  permission prompts, and the input editor.
- **Status bar**: model/provider, session id, cwd + git branch, live token/cost.
- **Tool cards**: collapsible; spinners while running, diffs for edits, syntax
  highlighting for code.
- **Input**: multiline editor with history and basic completion (`/` commands;
  `@` file references later).
- **Hint bar**: contextual keybindings and the current permission state.

### 11.3 Behavior

- Render `text.delta` incrementally; Markdown + code highlighting.
- Tool cards show name, arg summary, duration, status; output collapsed by
  default with expand/collapse.
- **Inline permission prompts**: on `permission.request`, show a modal with the
  command/path/diff preview and keys `y` approve, `n` deny, `a` always-allow.
- **Slash commands**: `/model`, `/provider`, `/new`, `/sessions`, `/compact`,
  `/theme`, `/help`, `/quit`. Shipped so far: `/new`, `/sessions`, `/clear`,
  `/help`, and `/quit`; the rest are open implementation tasks, tracked in 11.10.
- **Keys**: `Enter` send, `Shift+Enter` newline, `Ctrl-C` abort current turn,
  `Ctrl-D` quit, `Esc` cancel prompt, `Tab` complete, `Ctrl-F` search.
- **Follow**: sticky to the bottom while streaming; if the user scrolls up,
  freeze and show a "↓ new output" jump affordance. Never yank the viewport.
- **Large output**: truncate inside the card (e.g. 2k lines / 50KB) with a
  "show full" action that opens a **modal pager** that reuses the transcript
  keymap (including `Ctrl-F` search). Never dump unbounded text into the
  transcript.
- **Copy**: support renderer selection across the transcript plus an OSC 52
  "copy" action for the live region and tool cards.
- Session picker for `--continue`/resume.
- Graceful degradation: `--no-tui`, `NO_COLOR`, and non-TTY fall back to the
  plain streaming renderer.

### 11.4 Screen Mode, Scrollback & Paging

**Normal mode (v1): alternate screen.** The default `sapiens` TUI leaves
OpenTUI's `screenMode` unset, so its default `"alternate-screen"` applies —
mirroring opencode's full TUI. The transcript is an internal scrollbox owned by
the app:

- Enter the alternate screen on launch; restore the primary buffer on quit and
  from crash/`SIGINT` cleanup paths.
- A small **live region** at the bottom renders the in-progress turn; when it
  finishes, it folds into the transcript rather than printing to the primary
  buffer.
- **Modals** (permission, pager, session picker) are overlays inside the
  alternate screen; they never take over the transcript or the primary buffer.
- The app owns selection and copy (see 11.3); the user's shell history is
  untouched when the TUI exits.

**Mini mode (post-v1): split-footer commit-on-complete.** Mirror opencode's
`opencode mini` with a separate `sapiens mini` front-end: OpenTUI
`screenMode: "split-footer"` on the primary buffer, a small footer for the live
turn, and finished turns committed to native terminal scrollback. This is where
the previously confirmed hybrid model lives; it is also the committed-output
spike. Not part of v1.

Implementation notes:

- **Virtualization**: render only visible message parts plus a small overscan;
  memoize cards per part id.
- **Batching**: coalesce `text.delta` into ~30–60fps frames to keep redraw cheap.
- **Resize**: reflow the transcript; long transcripts may reflow lazily to stay
  responsive.
- **Committed-output spike (mini only)**: confirm OpenTUI's `split-footer` mode
  can commit static output to native scrollback before scheduling that mode.

### 11.5 Theming & UI State

- **v1 scope**: built-in **light** and **dark** palettes with `auto` detection.
  Custom/user themes are deferred.
- **Detection**: `NO_COLOR` / `CLICOLOR` first, then `COLORTERM` (truecolor),
  `TERM`, and OSC 11 background query / `COLORFGBG` to choose light vs dark under
  `auto`. Fall back to dark when unknown.
- **Semantic tokens**, not raw colors: `fg`, `muted`, `accent`, `border`,
  `success`, `warn`, `error`, `bg`, `diffAdded`, `diffRemoved`, `diffContext`,
  plus a syntax theme for code. Each palette provides 16-color and truecolor
  variants.
- **Precedence**: CLI flag → env → `tui.json` (user preference) → project
  defaults → auto-detect.
- **Commands**: `/theme [auto|light|dark]` with live preview; persist only on an
  explicit set, never on preview.
- **Accessibility**: strict `NO_COLOR`, reduced-motion flag (disables spinners),
  and a contrast check that rejects unreadable palettes at load.

### 11.6 Principles

- **View-only**: the TUI never contains agent logic; it sends intents and renders
  core events. This is what lets the same core power a future server.
- **Never block the loop** on rendering; buffer and batch deltas for smoothness.
- **Fine-grained updates**: Solid signals per message part, so streaming edits
  only re-render the affected nodes instead of the whole transcript.
- **Accessible defaults**: works without mouse, without color, in narrow widths.

**Confirmed:** pin OpenTUI/Solid versions; normal mode uses OpenTUI's default
`alternate-screen` with the internal scrollbox as the transcript; the modal pager
reuses the transcript keymap. The hybrid commit-to-native model is scoped to the
post-v1 mini mode, and its committed-output spike is an implementation task, not
an open decision.

### 11.7 Markdown Rendering (M4.4)

Approved for v1 as **M4.4**. The TUI renders completed and streaming assistant
text through OpenTUI's `MarkdownRenderable`; user messages, reasoning, tool cards,
notices, and errors stay plain text. This milestone is TUI-only: the headless
renderer keeps emitting plain text and NDJSON.

- **No new dependencies.** OpenTUI 0.9.9 already ships `MarkdownRenderable`,
  `CodeRenderable`, `SyntaxStyle`, tree-sitter, and the Solid `<markdown>` /
  `<code>` bindings.
- **Syntax style**: build one `SyntaxStyle` per TUI session from the active
  light/dark theme via `SyntaxStyle.fromStyles(...)` owned by
  `renderer.nativeScene`. With `NO_COLOR`, register no colors so structure still
  renders.
- **Token scope**: register markdown scopes (`markup.heading`, `markup.list`,
  `markup.quote`, `markup.link`, `markup.raw`, etc.) plus a compact code scope
  set (`keyword`, `string`, `number`, `function`, `type`, `comment`, `tag`,
  `attribute`, and friends) mapped to the existing palette.
- **Code highlighting**: pass the tree-sitter client from
  `getTreeSitterClient()`; code fence languages resolve from the fence info
  string. Highlighting is best-effort: if the worker or a parser is unavailable,
  the code still renders unhighlighted and the TUI does not fail.
- **Streaming**: assistant entries use `streaming` while they are the active
  assistant text and flip to static once the turn or step finishes. Markdown
  content updates in place rather than remounting per delta.
- **Stable keys**: the transcript list uses `<Index>` (not `<For>`) so streaming
  text updates the existing markdown renderable and code highlighter instead of
  tearing it down on every delta.
- **Fallback**: wrap markdown rendering in Solid's `ErrorBoundary`; on failure,
  render the assistant text as plain text.
- **Selection/paging**: markdown does not change transcript selection, scrolling,
  or the Ctrl-O tool expansion behavior. Custom code-block pagers and clickable
  links are deferred.

**Acceptance:** headings, emphasis, lists, quotes, links, inline code, tables,
and fenced code render; fences do not show raw backticks; code is highlighted
when a parser is available; streaming is incremental; `bun test` and
`bun run typecheck` pass without network access.

### 11.8 Sandbox Seam (M4.5, removed)

Landed as **M4.5** and then removed. The OS sandbox experiment (Seatbelt /
bubblewrap behind a `Sandbox` seam, `sandbox.mode`/`network` config, and the
`bash` wrapper) was deleted in favor of the rule engine plus approvals. There is
no `Sandbox` type, `ToolContext.sandbox`, `AgentRunOptions.sandbox`, or
`sandbox` config today; `bash` runs directly with the inherited environment.
Reintroducing OS confinement later is an additive change behind the tool
context, but nothing currently depends on the old seam. See
[`PERMISSIONS.md`](PERMISSIONS.md) for the containment that remains.

**Acceptance (historical):** profile/backend selection and config merging were
unit-tested before removal; `bun test` and `bun run typecheck` pass without the
seam.

### 11.9 TUI Readability (M4.6)

Landed as **M4.6**. The transcript adopts OpenCode's reading rhythm and adds a
responsive right sidebar without changing the agent or the headless renderer.

- **Headings**: assistant text keeps one `sapiens` heading per turn. Text that
  continues after a tool call appends without repeating the heading; the
  transcript derives this from entry order rather than storing extra state.
- **Typography**: a 2-column viewport inset, body text at column 5, and tool
  cards at column 8. Reasoning, notices, errors, and the working indicator share
  the body indent; assistant markdown is trimmed before rendering.
- **User messages**: rendered as a left-bordered panel backed by the theme
  `panel` color instead of a separate `you` label.
- **Tool cards**: use the theme `panel` background and a subtle left border so
  they read as cards rather than plain transcript lines; expanded output keeps
  the card indent.
- **Sidebar**: a 42-column right sidebar appears when the terminal is wider than
  120 columns, matching OpenCode's breakpoint. It shows context tokens, cost,
  input/output/cached/reasoning counts, model and provider, session id, cwd and
  branch, status, and key hints. The transcript and input pane take the
  remaining width.
- **Theming**: added a `panel` token to the light and dark palettes; `NO_COLOR`
  still degrades to no explicit background.
- **Layout polish**: status, input, and hint rows share the transcript inset,
  and the hint bar is shortened so it does not wrap at 80 columns.

**Acceptance:** a multi-step turn shows one assistant heading; body, user, and
tool content align at the documented columns; tool cards render with the panel
background; the sidebar appears only on wide terminals; `bun test` and
`bun run typecheck` pass without network access.

### 11.10 TUI Parity and `/new` (M4.7–M4.10)

Landed as **M4.7–M4.10**, plus `/new`. These are TUI-only refinements worked off
a gap list against opencode's layout; none of them touch the agent loop, the
headless renderer, or the NDJSON surface.

- **Split borders (M4.7)**: user blocks and tool cards draw left-edge and
  right-edge `┃` rules instead of a left border only, matching OpenCode's
  split-bordered user blocks and the siding already used by the thinking block.
  The transcript indent is unchanged, so body text and tool titles stay at
  column 5.
- **Collapsed tools (M4.9)**: a successful call collapses to its title row and
  duration with no output body, matching opencode's default of hiding completed
  tools. `Ctrl-O` still expands everything, and failed calls keep a short
  preview because the error text is the point of the card.
- **Modified files (M4.8)**: the sidebar lists files changed by successful
  `edit`/`write` calls under Context. Paths are relative to the working
  directory (or `~`-shortened when outside it), repeated edits collapse into a
  single `×N` row, and failed edits are omitted. Rows track the session's net
  effect: each file is snapshotted before its first `edit`/`write`, so a file
  created then deleted or edited back to its original contents drops out, while
  a changed file that is later deleted stays. opencode's per-file `+/-`
  counts are not reproducible here because tool output carries no diffstat.
- **Sidebar todos (M4.10)**: the session task list renders between Context and
  Modified files, sourced from the latest successful `todo` call so the
  transcript stays the single source of truth and no controller state is added.
  Items use `[ ]` / `[•]` / `[✓]` markers, the in-progress row takes the warning
  color, and the section disappears once every task is completed.
- **`/new`**: starts a fresh conversation without leaving the TUI — clears the
  transcript, resets the token/cost footer and session title, and asks the
  controller for a new session. `InteractiveSession.newSession` drops the message
  history, rotates to a new JSONL session file, forgets session-scoped permission
  grants, and repoints Herdr's agent session and resume command. `/new` is
  ignored while a turn is running so an in-flight stream is never pulled out from
  under the transcript; `/clear` still only clears the view.
- **`/sessions`**: an opencode-style picker over the transcript. It lists saved
  sessions newest first with title and relative time, filters as the user types,
  moves with arrows or Ctrl-P/N, and reopens the highlighted session on Enter.
  `InteractiveSession.resumeSession` swaps the store, permission grants, and
  Herdr target to the chosen id, and the TUI rebuilds the transcript from the
  saved model messages while restoring the title and usage. Like `/new`, it is
  ignored while a turn is running; Escape or Ctrl-C closes it.

**Acceptance:** completed tool calls collapse to a title row and expand under
`Ctrl-O`; failed calls keep a preview; modified-file and todo sections track the
transcript and vanish when empty; `/new` rotates the session and `/sessions`
reopens one, both refused while busy; render, controller, and parser tests cover
each behavior.

**Remaining TUI parity gaps.** One layout item is closed: the sidebar title now
sits above the scroll box rather than inside it, so it stays pinned while
Context, Todo, and Modified files scroll. Still open: the MCP and LSP sidebar
sections, which are blocked on M5 (MCP) and unstarted (LSP). The remaining
unimplemented slash commands listed in 11.3 —
`/model`, `/provider`, `/compact`, `/theme` — are self-contained TUI and CLI work
and are the cheapest next increment. These are implementation tasks, not open
decisions.

## 12. Extensibility (post-v1)

Design-time constraints to keep doors open:

- Tools are registered, not hardcoded; the loop takes a `ToolRegistry`.
- Events are typed and transport-agnostic (enables a server later).
- Config supports arbitrary provider entries.
- Front-ends are views; adding a client must not require core changes.

v1 roadmap items: MCP servers, custom commands, skills, plugins/hooks, LSP
diagnostics. Deferred to v2: `task`/subagents and `patch`.

## 13. Security & Permissions

See [`PERMISSIONS.md`](PERMISSIONS.md) for the engine and policy layer reference.

**Default posture (mimics opencode).** The base rule allows everything
(`*` on `*`), so reads, writes, commands, and `webfetch` are auto-allowed by
default. Two cases still ask: `.env` reads (default `read *.env` rules) and any
`read`/`edit` path outside `cwd` (a default `external_directory` ask rule
overrides the catch-all allow). There is no OS sandbox; containment is the rule
engine and approvals only.

**Rule model (mimics opencode).** Ordered `{ action, resource, effect }` rules;
**last matching rule wins**; no match means **ask**. Both `action` and
`resource` accept `*` (any chars, including `/`) and `?` (one char); a trailing
` *` also matches the resource without arguments. Path actions match
case-insensitively on macOS and Windows, and paths are normalized and matched
whole; path-action patterns expand `~`, `~/`, `$HOME`, and `$HOME/`.
Multi-resource operations: any `deny` denies; otherwise any `ask` asks;
otherwise allow. Sources are appended as `override` layers: defaults → global →
project → env → flags, for both `permissions` and `policies`. Like opencode,
`external_directory` gates both reads and edits that resolve outside `cwd`.

- **Actions** are plain strings: the agent emits `read`, `edit`, `shell`,
  `glob`, `grep`, `webfetch`, `todo`, `external_directory` (`bash` → `shell`,
  `write` → `edit`; and `task` when subagents land).

**Auto mode (`--yes`) mimics opencode.** It auto-approves `ask` decisions but
**never overrides `deny`**; configured denies stay enforced in non-interactive
runs. No silent "skip everything" flag in v1.

**Approvals.** The TUI offers `once` / `always` / `reject` and answers by
request id through the controller; the engine owns the pending registry
(`ask` / `reply` / `listPending` / `rejectPending` / `close`). `reject` rejects
every pending request; `reply`/`rejectPending` may carry a `message` that the
agent surfaces as a tool error. `always` stores the request's tool-supplied
`save` patterns as session grants and releases pending requests the new grants
now allow. Grants are persisted as `approval` records in the session JSONL and
reloaded when the session reopens; `/new` starts without them (project-durable
grants are still deferred). Abort and session close reject every pending
request. Non-interactive without `--yes` fails closed and exits nonzero when
anything is denied.

**Path guard.** `isPathWithin` canonicalizes with `realpath`, so symlink escapes
count as external. `read`/`edit` paths outside `cwd` ask via
`external_directory`. Sensitive-file handling is rule-based, not hard-coded in
the engine: `.env` reads ask by default (`.env.example` is allowed), users can
add more; the `grep` tool still skips sensitive files while searching.

**Bash policy (approvals only).** No extra built-in deny list: commands are
gated solely by the rule engine and approvals, per decision. A quote-aware
best-effort split derives one resource per top-level command for matching and
audit: it splits on `;`, newlines, `&&`, `||`, `|`, and background `&`, keeps
quoted separators literal, preserves redirections (`2>&1`, `&>`), surfaces
commands inside `$(...)`/backticks as extra resources, ignores `#` comments, and
treats heredoc bodies as opaque. Commands with no split use the whole command.
Always kill the process group on timeout/abort, cap output, and redact secrets.
Users who want a hard guard should add deny rules (e.g. `rm -rf *`, `sudo *`) —
ship a commented example.

**Secrets.** Never log API keys; redact known secret values from tool output and
events; don't store keys in project config; config files are `0600`.

**Network.** `webfetch` is allowed by default under the base `*` rule; add an
`ask`/`deny` rule to gate it. Block loopback/private/link-local addresses (SSRF),
strip credentials, cap size/time, re-check redirects, and label fetched content
as untrusted data to reduce prompt injection.

**Audit.** Every invocation logs tool, resources, decision, approver, reason,
matched rule, source, and metadata to the session JSONL and trace; redact known
secrets before persisting. The engine emits `permission.request` /
`permission.result` through an injected sink so the TUI, CLI renderers, and
Herdr stay in sync with the registry.

**Sandbox.** Removed. The M4.5 `Sandbox` seam (Seatbelt/bubblewrap, `sandbox`
config, `ToolContext.sandbox`) was deleted; `bash` now spawns directly. The rule
engine and approvals are the only containment, so a future OS sandbox would be
an additive change behind the tool context.

**Timing (updated):** the OS sandbox landed as **M4.5** and was later removed;
reintroducing it is post-v1.

## 14. Observability

- Structured logs to stderr (`--debug`), JSON option.
- Per-session trace file: each step, tool call, duration, token usage, cost.
- Token/cost meter in the TUI status bar and on completion; enforced budgets via
  config.
- Map and surface provider errors with actionable hints.

## 15. Testing Strategy

- **Unit**: tools against temp dirs; permission engine; config loading.
- **Provider mocks**: AI SDK mock models to drive deterministic agent-loop tests.
- **Golden sessions**: recorded transcript fixtures, replay and assert events.
- **TUI tests**: render to a virtual terminal buffer; snapshot frames; assert key
  paths (send, tool card render, permission modal) without a real TTY.
- **Integration**: a small opt-in suite hitting real providers behind an env flag.
- Use `bun test`; keep CI hermetic (no network by default).

**Fixtures (confirmed):** golden sessions are JSONL event parts (opencode-like)
so streaming and tool events replay deterministically; TUI frames snapshot the
virtual terminal buffer.

## 16. Roadmap (milestones)

v1 shipped **M0–M4.10**. **M5** and **M6** are the remaining milestones.

- **M0 — Scaffold**: Bun workspace, config loader, provider wiring, model registry.
- **M1 — Read-only agent**: agent loop + `read/glob/grep` + plain streaming CLI + `run`.
- **M2 — TUI shell**: alternate-screen transcript in an internal scrollbox,
  streaming text, input, tool cards, status bar over the read-only agent;
  `sapiens` launches it.
- **M3 — Act tools + permissions**: `bash`, `write`, `edit`, permission engine
  + inline TUI approval modals, and session persistence.
- **M4 — Context**: compaction/pruning, `todo`, `webfetch`, JSON events, cost meter.
- **M4.4 — TUI markdown**: render assistant output as streaming markdown with
  syntax-highlighted code fences, themed syntax styles, and a plain-text
  fallback.
- **M4.5 — Sandbox (removed)**: OS-level confinement (Seatbelt /
  bubblewrap-landlock / container) behind a `Sandbox` seam; landed, then removed
  in favor of the rule engine. Reintroduction is post-v1.
- **M4.6 — TUI readability**: one assistant heading per turn, OpenCode-style
  transcript indentation, panel-backed user and tool cards, and a responsive
  right sidebar.
- **M4.7 — Split borders**: left-and-right `┃` rules on user blocks and tool
  cards, leaving the documented text columns untouched.
- **M4.8 — Sidebar modified files**: files changed by successful `edit`/`write`
  calls, path-shortened, with repeated edits collapsed to `×N`, and rows dropped
  when the session left no net change: a file created then deleted, or one edited
  back to its original contents.
- **M4.9 — Collapsed tools**: successful calls collapse to a title row and
  duration; `Ctrl-O` expands; failures keep a short preview.
- **M4.10 — Sidebar todos**: the session task list from the latest `todo` call,
  with OpenCode's status markers and colors, hidden once all tasks complete.
- **`/new`**: restart the conversation in place — new transcript, new JSONL
  session, fresh permission grants, refused while a turn is running.
- **M5 — Extensibility**: MCP, custom commands, skills, plugins.
- **M6 — Server**: client/server protocol for multiple front-ends.

Deferred to v2: `patch` and `task`/subagents. The `sapiens mini` front-end
(split-footer, commit-on-complete native scrollback) ships post-v1.

**Queue / follow-up (post-v1)**: accept input while a turn is running, show it
as queued in the status line, and append it to the transcript at the next step
boundary, after the current step and its tool calls finish. Delivered
injections stay in the persisted history at the position they were sent; when
a turn ends before delivery, the message falls back to an ordinary follow-up
turn. If the turn is interrupted instead, the message is restored to the
composer and not sent. Interrupting the current step remains out of scope.

**Small-task model (post-v1)**: route the auxiliary, non-conversational model
calls to an optional cheaper model instead of the main one. In v1 both
session-title generation and compaction summaries call the selected model; a
`smallModel` config key (resolved through the same `models.json` registry,
falling back to `model` when unset) would send them elsewhere, and each aux
call's tokens and cost should be attributed to the model that produced them so
the cost meter does not misreport the main model's spend. The same switch is
the hook for later side calls.

**Open TUI tasks (not shipped):**

- **List the turns in a session**: `/sessions` picks a stored session but
  nothing enumerates what is inside one — a resumed session lands in the
  transcript and the user scrolls. A turn list (one row per user prompt with its
  timestamp, tool-call count, and the duration/token/cost footer the transcript
  already renders) would make a long session skimmable and give resume and
  `/compact` a concrete unit to point at. It reads history only, so it stays a
  view over the transcript rather than a new persisted structure.
- **Todo across turns**: the sidebar mirrors the latest successful `todo` call
  and hides itself once every task is completed, so the list is a progress meter
  rather than a record. Keeping the finished list inspectable for the rest of the
  session is an open refinement.

Each milestone ships with tests and a short changelog.

## 17. Open Questions (summary)

**None for v1.** All decisions above are ratified in the Decision Log. The
remaining unknowns are implementation tasks, not choices: the post-v1 OpenTUI
committed-output spike for mini mode, compaction prompt/size tuning, and the
standard details of the NDJSON event names. Add new questions here as **Proposed** and ratify
before treating them as settled.

## 18. Agent Design Notes

- Persona: concise, direct, tool-first; verify with tests when possible.
- Prompt must teach: how to use tools, when to ask, how to report failures,
  and how to keep changes minimal and idiomatic to the repo.
- Guardrails: prefer reading before editing; never commit unless asked; stop and
  ask when a task is ambiguous or destructive.
- Tool descriptions are part of the prompt surface — treat them as carefully as
  the system prompt.

---

_This green paper should be superseded by a technical design doc once the open
questions above are resolved._
