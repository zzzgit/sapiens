# Changelog

## Unreleased

- The status line animates the busy label instead of printing a static
  `Working…`: the ellipsis bounces, growing `Working`, `Working.`, `Working..`,
  `Working...` and then shrinking back, so the line reads as ongoing work
  without the dots ever snapping from three to none (`Editing` animates
  likewise while an edit tool runs). The dots advance on the renderer's
  animation clock, so they stop — and stop requesting frames — as soon as the
  turn ends.
- The sidebar footer names the checked-out branch after the working directory,
  `~/Desktop/projects/sapiens: main`, so the project and its branch read as one
  line. The suffix is omitted outside a git repository; the path was already
  `~`-shortened, and long values are clipped by the sidebar's width as before.
- The sidebar title now sits above the scroll box instead of inside it, matching
  opencode: it stays pinned while the Context, Todo, and Modified files sections
  scroll under it.
- `/fork` opens a turn picker and restarts the conversation from the chosen
  turn: the fork keeps the replay through that turn, the later turns leave the
  transcript, and the superseded original is deleted so `/sessions` does not
  list a near-identical duplicate. The fork inherits the replayed messages
  (including a compacted context), the session-scoped grants, and the usage of
  the retained turns, so approvals and the context/cost meters carry over. The
  command is refused while a turn is running. Adds
  `listSessionTurns`/`SessionTurn` and `ForkSessionOptions.retainMessages` to
  core, and `listForkTurns` plus the `TuiForkRequest` argument of `forkSession`
  to `TuiController`.
- Forked and other untitled sessions no longer share one name. A fork that
  drops turns drops the source title too, because that title names messages the
  fork no longer has; the continuation is titled by its next prompt, which is
  told the name it replaced so it cannot echo it. Titles are generated from the
  conversation's opening message rather than whichever prompt triggered the
  call, framed as text to name (the framing the model needs to stop answering
  the message instead of titling it), capped at 2k characters. A session that
  still has no title is listed in `/sessions` as `<project root> · <HH:MM>` of
  its creation, the fallback opencode uses, so duplicates stay distinguishable.
- The sidebar `Modified files` list now follows the net effect of a session
  instead of the tool calls alone, matching opencode. Each file is snapshotted
  just before the first `edit`/`write` that touches it and compared against the
  disk when the list renders, so a file created and then deleted (`write`, then
  `bash rm`) drops out, and so does a file edited back to its original contents.
  A pre-existing file that is changed and then deleted stays listed — the
  deletion is the change. Paths resolve the same way the tools do, including
  `~/...`.
- Input submitted while a turn is running is now injected between agent steps
  instead of waiting for the whole turn to finish. The status line shows it as
  queued, and the user message enters the transcript only when the current step
  and its tool calls complete, so streaming reasoning is not split. It stays in
  the   session history at that point for later turns. If the turn ends before it
  can be injected, the message falls back to an ordinary follow-up. Interrupting
  a turn now restores any queued message to the composer instead of sending it,
  and keeps the interrupted prompt in session history so the next turn has
  context. Adds `steer` to `TuiController`, `onSteeringReady`/`AgentSteering` to
  core, and the `steering.delivered` event; true interruption of the current step
  is still out of scope.
- The sidebar `Context` block pairs each token count with its detail instead of
  listing them separately: `1.7M, 1.7M cached` then `17k, 7.8k reasoning`. The
  redundant total-tokens row is gone (the total still shows in the status row
  and tool-card footer), and cost stays on its own line under the header.
- The system prompt now includes `AGENTS.md` instructions found from `cwd` up to
  the git root, concatenated root-first and capped at 32k characters. Disable
  with `"instructions": false` in config. The prompt also tells the agent to
  append durable, repo-specific gotchas (or rules the user asks it to remember)
  to the nearest `AGENTS.md` with edit.
- `/sessions` opens an opencode-style searchable session picker: saved sessions
  are listed newest first with their title and relative time, arrow keys (or
  Ctrl-P/N) move, printable characters filter, and Enter reopens the selection.
  Reopening rebuilds the transcript from the persisted model messages and
  restores the title, usage/cost, permission grants, and Herdr resume target. The
  command is refused while a turn is running, and Escape or Ctrl-C closes it.
  Adds `listSessions`/`readSessionUsage` to core, `listSessions`/`resumeSession`
  to `TuiController`, and a model-message-to-transcript converter.
- The system prompt now frames `AGENTS.md` as agent memory rather than project
  documentation: the injected block is described as notes written for the agent,
  and a rule says not to edit, reformat, reorder, or "update" those files during
  ordinary documentation or refactor work, and not to record plans, progress, or
  session state in them.
- Removed the OS sandbox: deleted `packages/tools/src/sandbox.ts`, its tests, the
  `Sandbox` type, `ToolContext.sandbox`, `AgentRunOptions.sandbox`,
  `sandbox: { mode, network }` config, the CLI/session wiring, and the `--debug`
  sandbox line. `bash` now spawns directly.
- Defaults now allow everything (`*` on `*`) and ask only for `.env` reads
  (`*.env`, `*.env.*`; `*.env.example` is allowed). Sensitive files are no longer
  hard-coded in the permission engine or the `read` tool; the `grep` tool still
  skips them. VCS-write checks were removed.
- `external_directory` now gates `read` and `edit` paths outside `cwd`; external
  reads ask too. Permission actions are plain strings (`bash` → `shell`,
  `write` → `edit`), and matching supports a trailing ` *` optional-argument form
  plus `~`/`$HOME` expansion in path-action patterns.
- Fixed external-path gating: the default catch-all allow rule also matched
  `external_directory`, so outside-`cwd` reads and edits were allowed without a
  prompt. Defaults now include `external_directory *` → `ask` after the
  catch-all, which later config rules can override.
- Added a `policies` config list (`allow`/`deny`) and a `PolicyEngine` seam; the
  shipped `createNoopPolicyEngine` does not enforce it yet.
- Session grants persist as `approval` records in the session JSONL and reload
  with `readSessionApprovals` when a session reopens; `/new` starts without them.
- `reply`/`rejectPending` accept an optional `message`; rejecting rejects every
  pending request (no longer only the `source.messageID` batch). The message
  flows through outcomes, audit records, events, and the agent's tool error.
- Shell scanner: splits background `&`, preserves redirections (`2>&1`, `&>`),
  surfaces `$(...)`/backtick commands as extra resources, skips `#` comments, and
  treats heredoc bodies as opaque.
- Moved the TUI permission modal into `packages/tui/src/permission.tsx`.

## Permission engine consolidation (0.2.0)

- Consolidated the engine around an opencode-style policy algebra: ordered
  `override` layers plus `fallback` grants that settle `ask` without overriding
  `allow` or `deny` (`evaluate`, `evaluateAll`, `reachableEffects`,
  `isActionDenied`, `hasDeny`, `relevant`).
- Rules accept wildcard actions (`*`, `?`); path actions
  (`read`/`edit`/`external_directory`) match case-insensitively on macOS and
  Windows.
- Requests carry `resources[]`, tool-supplied `save` patterns, `metadata`, and
  `source`. Bash splits into top-level subcommands; edit saves the parent
  directory; webfetch saves the origin; bash saves nothing.
- The engine owns pending requests (`ask`/`reply`/`listPending`/`close`):
  `reject` cancels the same `source.messageID` batch; `always` saves grants and
  releases now-allowed pending requests; abort and close reject everything.
- The engine emits `permission.request`/`permission.result` through an injected
  sink; audit records include the matched rule, source, and metadata.
- Approval vocabulary is `once` / `always` / `reject`. The TUI answers by id
  through `controller.replyPermission`, and the modal shows the resources plus
  the `always` save scope.
- Headless runs return a nonzero status when a permission is denied; the plain
  renderer prints permission lines.
- Migrations: `PermissionRequest.resource` → `resources: string[]`;
  `PermissionApprovalChoice` and `"session"` → `PermissionReply` and `"always"`;
  the agent/TUI `approve` callback → `TuiController.replyPermission(id, choice)`.
  The `PermissionApprover`/`engine.authorize` compatibility adapter is removed;
  headless callers fail closed on `ask`, and interactive callers answer through
  `reply`.
- Tests: 253 pass (`bun test`); `bun run typecheck` clean.
- Added `PERMISSIONS.md` covering the engine, policy algebra, request model,
  pending registry, events, audit, and a detailed opencode comparison
  (shared semantics, differences, and deferred capabilities).

## `/new`

- `/new` starts a fresh conversation without leaving the TUI: it clears the
  transcript, resets the token/cost footer and the session title, and asks the
  controller for a new session. `/clear` still only clears the view.
- `InteractiveSession.newSession` drops the message history, rotates to a new
  JSONL session file, forgets session-scoped permission grants, and repoints
  Herdr's agent session and resume command at the new session.
- `/new` is ignored while a turn is running, so an in-flight stream is never
  pulled out from under the transcript; the notice asks to finish or abort
  first.
- `/help` and the unknown-command hint list the new command.
- Added render tests for the reset and the busy guard, plus a controller test
  for session-id rotation. The suite is now 233 tests.

## M4.10 — Sidebar todos

- The sidebar now shows the session task list between Context and Modified files.
  The list comes from the latest successful `todo` call, so the transcript keeps a
  single source of truth and no controller state is added. Items use opencode's
  `[ ]` / `[•]` / `[✓]` markers, the in-progress row takes the warning color, and
  the whole section disappears once every task is completed, matching opencode's
  `Todo` section.
- The transcript entry for a `todo` call now carries the parsed item list, which
  keeps malformed input from blanking the section.
- Added unit tests for parsing and collection plus render tests for the section
  and its colors. The suite is now 230 tests.

## M4.9 — Collapsed tool calls and muted paths

- Successful tool calls now collapse to their title row and duration, with no
  output body, matching opencode's default of hiding completed tools. Ctrl-O
  still expands everything, and failed calls keep a short preview since the
  error text is the point of the card.
- Modified-file paths in the sidebar render in the muted color under the
  `Modified files` title, which stays at full text color, matching opencode's
  sidebar hierarchy. The `×N` count shares the muted row.
- Added render tests for the collapsed title row, the Ctrl-O expansion, the
  failed-call preview, and the muted path color. The suite is now 221 tests.

## M4.8 — Sidebar modified files

- The sidebar now lists files changed by successful `edit`/`write` calls under
  Context. Paths are relative to the working directory (or `~`-shortened when
  outside it), repeated edits of one file collapse into a `×N` row, and failed
  edits are omitted. opencode's per-file `+/-` counts are not reproducible here:
  tool output carries no diffstat.
- Added a render test for the section. The suite is now 217 tests.

## M4.7 — TUI split borders

- User message blocks and tool cards now draw left-and-right `┃` rules instead
  of a left border only, matching OpenCode's split-bordered user blocks and the
  siding already used by the thinking block. The transcript indent is unchanged,
  so body text and tool titles stay at column 5.
- Added a render test for the split borders. The suite is now 216 tests.

## M4.6 — TUI readability

- Assistant text streams as one transcript block per turn. Text that continues
  after a tool call appends without starting a new block; the transcript derives
  this from entry order rather than extra stored state.
- Applied OpenCode-style typography: a 2-column transcript inset, body text at
  column 5, tool cards at column 8, consistent indentation for reasoning,
  notices, errors, and the working indicator, and a left-bordered panel for user
  messages instead of a separate `you` label. Assistant markdown is trimmed
  before rendering.
- Tool cards now use the theme `panel` color with a subtle left border so they
  stand out from the terminal background. Status, input, and hint rows share the
  transcript inset, and the hint bar is shortened so it does not wrap at 80
  columns.
- Completed tool cards lead with a `#` marker instead of a `✓`, and drop the
  redundant `ok` word — the duration alone conveys success. Failures keep
  `✗ failed <duration>`; running cards keep `◆ running`.
- Added a responsive right sidebar (42 columns, visible above 120 columns) that
  surfaces context tokens, cost, input/output/cached/reasoning counts, model and
  provider, session id, cwd and branch, status, and key hints. The transcript and
  input pane take the remaining width.
- Each assistant turn ends with a muted `▣ model · duration` footer in
  the transcript, mirroring OpenCode's turn summary without its agent-mode
  label, and replacing the earlier `sapiens` heading above the reply. Turn usage
  now folds into that same line
  (`▣ model · duration · tokens · cost`) instead of a separate `[turn]`
  notice, so every turn closes with exactly one muted footer.
- Aborted turns fold into the footer as `▣ model · interrupted`
  instead of printing a separate `[aborted]` notice, so every turn still closes
  with exactly one muted footer.
- While a file-editing tool is running, the prompt status reads `editing…`
  instead of `working…`. `edit` and `write` count as edits; `bash` can modify
  files but is not detectable, so it keeps the generic status.
- Added a `panel` token to the light and dark palettes and tests for transcript
  indentation, tool-card backgrounds, wide-terminal sidebar rendering, and turn
  footers. The suite is now 214 tests.

## M4.5 — Sandbox

- Added a `Sandbox` seam in `@sapiens/tools`. `createSandbox` selects Seatbelt
  (`sandbox-exec`) on macOS, bubblewrap (`bwrap`) on Linux, or a no-op backend,
  and exposes `backend`, `active`, and `wrap(command)`.
- Bash commands now run through the sandbox. The Seatbelt profile allows reads,
  denies all file writes, then re-allows writes under the workspace realpath,
  temp dirs, and device sinks; `network: false` also denies the network.
- Added `sandbox: { mode, network }` config. `mode` is `auto` (default),
  `off`, or `required` (fail closed when no backend exists); `network` defaults
  to allowed. The CLI creates one sandbox per session and reports the backend
  under `--debug`, and the TUI session forwards it to the agent.
- Agent run options and tool contexts carry the sandbox; only `bash` spawns
  arbitrary processes, so it is the only consumer today. Container backends can
  be added behind the same seam.
- Added tests for profile generation, backend selection, config merging, and a
  real Seatbelt write-confinement check on macOS. The suite is now 154 tests.

## M4.4 — TUI markdown

- Assistant text now renders as markdown in the TUI via OpenTUI's
  `MarkdownRenderable`: headings, emphasis, lists, quotes, links, inline code,
  tables, and fenced code blocks. User messages, reasoning, tool cards, notices,
  and errors stay plain text.
- Fenced code blocks are syntax-highlighted with the tree-sitter client and a
  theme-aware `SyntaxStyle`; light/dark palettes and `NO_COLOR` are respected.
  Missing workers or parsers degrade to unhighlighted code.
- Streaming assistant text updates the existing markdown renderable in place.
  The entry list uses `<Index>` so deltas do not remount markdown or its code
  highlighter, and `streaming` is set only for the active assistant entry.
- Markdown rendering has a Solid `ErrorBoundary` fallback to plain text. No new
  dependencies; OpenTUI already ships markdown, code, and tree-sitter support.
- Added render tests for markdown structure, code-fence rendering, and themed
  syntax colours, plus tests for the syntax-token map. The suite is now 140
  tests total.

## M4 — Context

- Added the `todo` and `webfetch` tools. `todo` replaces the session task list
  each call and renders status counts. `webfetch` fetches http(s) URLs as
  markdown or text, follows a capped number of redirects, blocks loopback,
  private, link-local, and reserved addresses (including DNS results), rejects
  embedded credentials, caps time and size, and labels responses as untrusted
  data.
- Added context compaction in the core agent. When the estimated context reaches
  ~85% of the model window, older turns are summarized by the model into a
  synthetic message while recent turns and tool call/result pairs stay intact.
  The summary prompt preserves file paths, decisions, commands and tests, and
  open tasks. Oversized tool outputs are pruned behind references.
- Sessions record the compacted context as a `context` record so resumed
  sessions replay the compacted history instead of recompacting every turn.
- `sapiens run --json` now emits NDJSON events mirroring the EventBus
  (`step.*`, `tool.*`, `text.delta`, `permission.*`, `compaction`, `usage`,
  `error`, `turn.finish`) on stdout.
- Added a token/cost meter on completion in the headless renderer and after each
  TUI turn, alongside the existing status-bar meter. Cost uses model pricing and
  cached-input rates.
- `config.tools` toggles now filter the registry, and the system prompt explains
  when to use `todo` and how to treat fetched web content.
- Added tests for the new tools, HTML conversion and SSRF guards, context
  estimation/pruning/compaction, session context replay, and NDJSON rendering.
  The suite is 136 tests total and still needs no network.

## M3 — Act tools, permissions, and sessions

- Added the `edit`, `write`, and `bash` tools. `edit` replaces an exact string
  (unique by default, optional `replaceAll`), `write` creates parent directories
  as needed, and `bash` runs in the workspace with a 120s default timeout, output
  caps, and process-group cleanup on abort or timeout. `ALL_TOOLS` now combines
  the read-only and act tools.
- Added the ordered permission engine (wildcards `*`/`?`, last matching rule
  wins, no match asks) with Codex-style defaults: workspace reads and mutations
  are allowed, external edits and `webfetch` ask, and sensitive paths (`.env`,
  keys, `.ssh`, `.git` writes) always ask. `--yes` auto-approves asks but never
  overrides an explicit `deny`. Session-scoped `always` grants are remembered.
- The agent gates every tool through the engine; denials return a "permission
  denied" tool result so the model can adapt, and `permission.request` /
  `permission.result` events are emitted for audits.
- Added append-only JSONL sessions under
  `$XDG_DATA_HOME/sapiens/sessions/<id>.jsonl` (or `~/.local/share/...`), storing
  the session header, replayed messages, permission audits, and turn summaries.
  `--session <id>` resumes a session and `--continue` resumes the newest one in
  both `sapiens run` and the TUI.
- The TUI now renders an inline permission modal with `y` (once), `a` (always for
  the session), and `n`/`Esc` (reject); aborts resolve pending prompts cleanly.
  The welcome text and system prompt now describe the read/write posture instead
  of the read-only milestone.
- Added tests for the act tools, rule matching and approvals, agent gating,
  session round-trips, CLI flags, and the TUI approval modal. The suite is 115
  tests total and still needs no network.

## M2 — TUI shell

- Added the OpenTUI 0.9.9 + Solid.js front-end in `@sapiens/tui`: an
  alternate-screen transcript in an internal scrollbox, streaming assistant and
  reasoning text, collapsible tool cards with capped output, a status bar
  (model, session, cwd, git branch, tokens, cost), a multiline input editor, and
  a contextual hint bar.
- `sapiens` and `sapiens tui` now launch the TUI; non-TTY runs and
  `sapiens --no-tui` fall back to help, and `sapiens run` stays headless. Input
  queues while a turn finishes; `Enter` sends, `Shift+Enter` adds a newline,
  `Ctrl-C` aborts, `Ctrl-D` quits, `Ctrl-O` expands/collapses tool output.
- Added built-in dark/light palettes with `auto` detection, `NO_COLOR` and
  `TERM=dumb` handling, and `/help`, `/clear`, and `/quit` commands.
- Extended the core agent to accept a message history and return replayable
  response messages; the CLI `InteractiveSession` keeps multi-turn context in
  memory for the TUI (durable sessions remain M3).
- Added TUI tests rendered to a virtual terminal buffer plus transcript, theme,
  formatting, and CLI dispatch tests. The suite is 85 tests total and needs no
  network.

## M1 — Read-only agent

- Added the `read`, `glob`, and `grep` tools with zod input schemas, line-capped
  output, sensitive-file refusal (`.env`, `*.pem`, `id_*`, `.ssh`, `.aws`,
  `.npmrc`, `.netrc`), binary detection, and a ripgrep-backed `grep` with a
  hermetic JavaScript fallback.
- Added the core `EventBus`, system-prompt builder, and multi-step agent loop on
  the AI SDK with typed streaming events (`text.delta`, `reasoning.delta`,
  `tool.start`, `tool.end`, `step.*`, `usage`, `error`, `turn.finish`).
- Enforced the configured step limit (default 25), the 3-identical-call doom-loop
  guard, clean aborts, and provider-error hints in fatal messages.
- Added `sapiens run "<prompt>"` with plain streaming output (progress and tool
  activity on stderr, final answer on stdout), `--model`, `--provider`, `--cwd`,
  `--debug`, `--help`, and `--version`; exit code 0 on a natural stop, 1 for
  aborts, limits, and failures.
- When several providers are configured, prompt for a model on a TTY and persist
  the choice to the global JSONC config without dropping comments (mode `0600`).
- Added 30 tests across tools, core (mocked AI SDK streams), config persistence,
  and CLI parsing/dispatch; the suite is 53 tests total and needs no network.

## M0 — Scaffold

- Added the Bun workspace with the six confirmed packages: `core`, `tools`,
  `providers`, `config`, `cli`, and `tui`. `core`, `tools`, `cli`, and `tui` are
  placeholders until their milestones.
- Implemented the layered config loader (JSONC, zod-validated): code defaults →
  global `~/.config/sapiens/config.jsonc` (or `$XDG_CONFIG_HOME`) → nearest
  project `sapiens.jsonc` → `SAPIENS_*` env vars → CLI flags. Permission rules
  append across sources; provider entries and headers merge; later scalar keys
  win. `SAPIENS_CONFIG` overrides the global path.
- Added the bundled, user-overridable model registry
  (`packages/providers/models.json` plus `~/.config/sapiens/models.json`) with
  context windows, tool/vision capabilities, pricing, and exactly one default.
- Wired the AI SDK provider adapters for Anthropic, OpenAI, Google, and generic
  OpenAI-compatible endpoints, including the confirmed default-model rule
  (explicit model → single configured provider → prompt when several are
  configured).
- Added provider error classification (auth, rate-limit, context-overflow,
  network, invalid-request) and token-usage normalization across AI SDK shapes.
- Added 23 hermetic `bun test` tests covering config layering and errors,
  registry overrides, model selection, adapter construction, and normalization.
- No network calls are made by the test suite; the agent loop and read-only
  tools land in M1.
