# Sapiens Green Paper Quiz

A self-test for the decisions in [GREENPAPER.md](./GREENPAPER.md). Answer first,
then expand the **Answer** blocks. If you disagree with an answer, the paper is
the source of truth.

---

## Foundations

### Q1. What language and runtime does the project target?

<details><summary>Answer</summary>

TypeScript running on **Bun**.
</details>

### Q2. What are the two front-ends in v1?

<details><summary>Answer</summary>

The **headless CLI** (`sapiens run`) and the **interactive TUI** (`sapiens`).
</details>

### Q3. Which roadmap milestones ship in v1?

<details><summary>Answer</summary>

**M0–M4** only: scaffold, read-only agent, TUI shell, act tools + permissions,
and context management. M4.5 and later are post-v1; the split-footer `mini` mode
is post-v1.
</details>

### Q4. Name the non-goals for v1.

<details><summary>Answer</summary>

No Windows-first support, no web UI/IDE plugins, no cloud sync/teams, and no
multi-agent orchestration. MCP, custom commands, skills, and plugins are post-v1;
`patch` and `task`/subagents are deferred to v2.
</details>

---

## Architecture

### Q5. Name the six Bun workspace packages and their responsibilities.

<details><summary>Answer</summary>

- `core` — agent loop, session store, permission engine, prompt builder, EventBus
- `tools` — tool definitions + implementations
- `providers` — AI SDK wiring, model registry, capability metadata
- `config` — schema + loaders
- `cli` — arg parsing, headless run, plain streaming renderer
- `tui` — OpenTUI + Solid.js view layer
</details>

### Q6. Is v1 a single process or client/server? What changes later?

<details><summary>Answer</summary>

**Single process in v1.** It is explicitly temporary: M6 replaces it with a
client/server split, and the EventBus + view-only front-ends exist so the core
can move behind a protocol without rewriting UI code.
</details>

### Q7. What rule keeps front-ends decoupled from the agent?

<details><summary>Answer</summary>

Front-ends are **view-only**: they emit user intents and subscribe to typed
`EventBus` events. No agent/business logic lives in a renderer.
</details>

---

## Agent Loop

### Q8. Define a *turn* vs. a *step*.

<details><summary>Answer</summary>

A **turn** is one user prompt driven to completion. A **step** is one model call;
it may contain text, reasoning, and N tool calls whose results feed the next step.
</details>

### Q9. Do we start with the AI SDK's built-in multi-step mode or a manual loop?

<details><summary>Answer</summary>

**Built-in multi-step first**, using its step/stop hooks for budgets, compaction,
and loop detection. Refactor to a manual outer loop only if those hooks prove
insufficient.
</details>

### Q10. What happens at the step limit?

<details><summary>Answer</summary>

At **25 steps** the turn pauses, summarizes progress, and asks the user to
continue or stop. Cost and wall-clock budgets are **off** by default.
</details>

### Q11. When does compaction trigger, and what must it preserve?

<details><summary>Answer</summary>

At **~85% of the model window**, the model summarizes older turns into a synthetic
message while keeping recent turns and tool pairs intact. It must preserve
**file paths, decisions, tests run, and open tasks**.
</details>

### Q12. What is the doom-loop guard?

<details><summary>Answer</summary>

If the same tool with the same arguments repeats **3 times**, stop and ask the
user.
</details>

### Q13. How are tool calls ordered?

<details><summary>Answer</summary>

**Read-only tools run in parallel; side-effecting tools are serialized** through a
single queue so permission prompts and mutations never interleave.
</details>

### Q14. How are permission denials and tool failures handled?

<details><summary>Answer</summary>

They are returned as **tool results** ("denied" or structured error) so the model
can adapt; they do not abort the turn. Fatal auth/config errors do abort with an
actionable message.
</details>

### Q15. Is mid-turn steering in v1?

<details><summary>Answer</summary>

No — it is **deferred to post-v1**. Input queues until the turn ends.
</details>

---

## Tools, Providers, Sessions, Config

### Q16. List the eight v1 tools. Which tools are deferred?

<details><summary>Answer</summary>

`read`, `write`, `edit`, `bash`, `glob`, `grep`, `webfetch`, `todo`.
Deferred to **v2**: `patch` (unified diff) and `task` (subagent delegation).
</details>

### Q17. Which provider layer, adapters, and default-model rule?

<details><summary>Answer</summary>

The **Vercel AI SDK**, with adapters for Anthropic, OpenAI, Google, and a generic
`openai-compatible` endpoint. The default model is the **first configured
provider**; if more than one is configured, prompt once and persist the choice.
Model metadata ships as a bundled, overridable `models.json`.
</details>

### Q18. Where are sessions stored and how long are they kept?

<details><summary>Answer</summary>

User-global JSONL at `~/.local/share/sapiens/sessions/<id>.jsonl`. Sessions are
kept **forever** (no auto-prune); users delete them manually.
</details>

### Q19. What are the config files, and where do TUI preferences go?

<details><summary>Answer</summary>

Behavior config is JSONC: `~/.config/sapiens/config.jsonc` (global) and
`sapiens.jsonc` (project), layered with defaults, env (`SAPIENS_*`), and CLI flags.
TUI preferences (theme, reduced motion, mouse) live separately in
`~/.config/sapiens/tui.json`.
</details>

### Q20. What does `--json` emit, and what are the exit codes?

<details><summary>Answer</summary>

`--json` emits **NDJSON events** mirroring the EventBus. Exit codes are minimal:
`0` success, `1` any failure (including denied, aborted, or limit-reached).
</details>

---

## Terminal UI

### Q21. What is the TUI stack?

<details><summary>Answer</summary>

**OpenTUI** rendered with **Solid.js** (chosen over Ink and neo-blessed). The
normal TUI leaves OpenTUI's `screenMode` unset, so the `alternate-screen` default
applies.
</details>

### Q22. What screen and scrollback model does normal mode use, and where does the hybrid model live?

<details><summary>Answer</summary>

Normal mode uses the **alternate screen** with the whole transcript in an
**internal scrollbox**; the app owns scrolling, search, and copy. The **hybrid
commit-on-complete** model (finished turns printed to native scrollback) is
reserved for the post-v1 **mini mode**, which uses OpenTUI's `split-footer`.
</details>

### Q23. How is large tool output handled?

<details><summary>Answer</summary>

Truncate inside the card (**2k lines / 50KB**) with a "show full" action that opens
a **modal pager**. The pager **reuses the transcript keymap** (including `Ctrl-F`
search).
</details>

### Q24. What theme scope and `auto` fallback did we choose?

<details><summary>Answer</summary>

Built-in **light and dark** palettes with `auto` detection; custom themes are
deferred. If detection fails, **assume dark**. `NO_COLOR`, reduced motion, and a
contrast check are respected.
</details>

### Q25. Name the keybindings and the v1 slash commands.

<details><summary>Answer</summary>

Keys: `Enter` send, `Shift+Enter` newline, `Ctrl-C` abort, `Ctrl-D` quit, `Esc`
cancel, `Tab` complete, `Ctrl-F` search.

Slash commands: `/model`, `/provider`, `/new`, `/sessions`, `/compact`, `/theme`,
`/help`, `/quit`.
</details>

---

## Permissions & Security

### Q26. What is the default permission posture, and which product is it mimicking?

<details><summary>Answer</summary>

It mimics **OpenAI Codex's "Ask for approval"**: workspace `workspace-write` +
`on-request` approvals. Reads are allowed broadly (except sensitive files), and
reads/edits/commands **inside the workspace are auto-allowed**; it **asks before
editing outside the workspace or using the internet**.
</details>

### Q27. Describe the rule engine semantics.

<details><summary>Answer</summary>

Opencode-style ordered `{ action, resource, effect }` rules; **last match wins**;
no match means **ask**. Wildcards are `*` (any chars incl. `/`) and `?` (one char).
Multi-resource operations: any `deny` denies, else any `ask` asks, else allow.
`external_directory` gates **mutations only**; external reads are allowed.
</details>

### Q28. What does `--yes` do — and not do?

<details><summary>Answer</summary>

It **auto-approves `ask` decisions but never overrides `deny`**. Configured denies
stay enforced in non-interactive runs. There is no "skip everything" flag in v1.
</details>

### Q29. What are the grant scopes, and what does "reject" do?

<details><summary>Answer</summary>

Grants are `once` or `session` only (project-durable grants deferred). **Reject**
rejects the current request **and other pending requests** in the session.
</details>

### Q30. What is the bash-guard policy, and when does the OS sandbox land?

<details><summary>Answer</summary>

**Approvals only** — no extra built-in deny list; commands are gated by the rule
engine and approvals. Process groups are killed on timeout/abort, output is capped
and secrets redacted. The **OS sandbox** lands as **M4.5**, before extensibility.
</details>

---

## Operations & Roadmap

### Q31. What observability ships in v1?

<details><summary>Answer</summary>

Structured logs, a per-session trace file (steps, tool calls, durations, tokens,
cost), and a token/cost meter in the TUI status bar and on completion.
</details>

### Q32. What is the testing strategy and fixture format?

<details><summary>Answer</summary>

Unit tests, AI SDK provider mocks, golden sessions, and TUI tests rendered to a
virtual terminal buffer. Golden fixtures are **JSONL event parts** (opencode-like).
Integration tests against real providers are opt-in; CI is hermetic via `bun test`.
</details>

### Q33. Recite the roadmap and its version boundaries.

<details><summary>Answer</summary>

M0 scaffold → M1 read-only agent → M2 TUI shell (read-only, alternate screen) →
M3 act tools + permissions → M4 context → **M4.5 sandbox** → M5 extensibility →
M6 server. v1 ships **M0–M4**; later milestones are post-v1. The split-footer
mini mode with commit-on-complete native scrollback is post-v1. `patch` and
`task`/subagents are v2.
</details>

---

_Scoring guide: 30+ correct = you can implement M0. 20–29 = re-read the Decision
Log. Below 20 = read the green paper end to end before writing code._
