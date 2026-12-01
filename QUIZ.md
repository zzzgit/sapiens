# Sapiens Green Paper Quiz

A self-test for the decisions in [GREENPAPER.md](./GREENPAPER.md), with the engine
details backed by [PERMISSIONS.md](./PERMISSIONS.md). Pick one option per
question, then expand the **Answer** blocks. If you disagree with an answer, the
paper is the source of truth.

---

## Contents

82 questions in 7 sections.

### Foundations (Q1–Q5)

- **Q1.** Which language and runtime does the project target?
- **Q2.** What are the two front-ends in v1?
- **Q3.** Which roadmap milestones ship in v1?
- **Q4.** Which of these is a stated non-goal for v1?
- **Q5.** What is the stated core flow of a task?

### Architecture (Q6–Q9)

- **Q6.** Which set lists the six Bun workspace packages?
- **Q7.** Is v1 a single process or client/server, and what changes later?
- **Q8.** What rule keeps front-ends decoupled from the agent?
- **Q9.** What does `core` depend on in the layer diagram?

### Agent Loop (Q10–Q22)

- **Q10.** What is a *turn* vs. a *step*?
- **Q11.** Do we start with the AI SDK's built-in multi-step mode or a manual loop?
- **Q12.** What happens at the step limit?
- **Q13.** When does compaction trigger, and what must it preserve?
- **Q14.** What is the doom-loop guard?
- **Q15.** How are tool calls ordered?
- **Q16.** How are permission denials and tool failures handled?
- **Q17.** Is mid-turn steering in v1?
- **Q18.** Which sequence is emitted during a step?
- **Q19.** Which stop conditions are active by default?
- **Q20.** What are the message "parts"?
- **Q21.** How are provider and tool errors handled?
- **Q22.** What does `Ctrl-C` do mid-turn?

### Tools, Providers, Sessions, Config (Q23–Q36)

- **Q23.** Which set is the eight v1 tools?
- **Q24.** Which provider layer, adapters, and default-model rule did we choose?
- **Q25.** Where are sessions stored and how long are they kept?
- **Q26.** What are the config files, and where do TUI preferences go?
- **Q27.** What does `--json` emit, and what are the exit codes?
- **Q28.** In what order are config layers applied?
- **Q29.** What does every tool definition consist of?
- **Q30.** What does the model registry store, and what is it used for?
- **Q31.** How does the provider layer normalize results and errors?
- **Q32.** How do you resume a session from the CLI?
- **Q33.** Which flag set belongs to `sapiens run`?
- **Q34.** How does the headless renderer split its streams?
- **Q35.** What happens in a non-interactive run without `--yes`?
- **Q36.** How are large tool outputs handled in context?

### Terminal UI (Q37–Q51)

- **Q37.** What is the TUI stack?
- **Q38.** What screen and scrollback model does normal mode use, and where does the hybrid model live?
- **Q39.** How is large tool output handled?
- **Q40.** What theme scope and `auto` fallback did we choose?
- **Q41.** Which key set and slash-command set are confirmed for v1?
- **Q42.** Which regions make up the layout?
- **Q43.** Which keys does the inline permission modal use?
- **Q44.** What is the follow/scroll behavior?
- **Q45.** How does copy work in the TUI?
- **Q46.** In M4.4, which transcript content renders as markdown?
- **Q47.** What keeps streaming markdown stable?
- **Q48.** What are the sidebar and indentation numbers?
- **Q49.** How do completed tool calls render after M4.9?
- **Q50.** How does `/new` differ from `/clear`?
- **Q51.** What happened to the sandbox seam?

### Permissions & Security (Q52–Q76)

- **Q52.** What is the default permission posture, and which product does it mimic?
- **Q53.** Which statement matches the rule engine semantics?
- **Q54.** What does `--yes` do — and not do?
- **Q55.** What are the grant scopes, and what does "reject" do?
- **Q56.** What is the bash-guard policy, and what is the OS sandbox status?
- **Q57.** Where does the permission engine live, and why is it not its own package?
- **Q58.** How do action and resource wildcards behave, and which actions ignore case?
- **Q59.** What is the difference between policy `override` and `fallback`?
- **Q60.** Which fields does a permission request carry?
- **Q61.** Which sequence is the decision pipeline?
- **Q62.** How do session grants work, and what must they cover?
- **Q63.** Which description matches the pending request registry?
- **Q64.** What does `reject` cancel, and where does the batch key come from?
- **Q65.** What exactly does an `always` reply do?
- **Q66.** Who emits permission events, and when are they suppressed?
- **Q67.** What extra fields does the audit record include, and where does it go?
- **Q68.** Which save patterns do tools propose?
- **Q69.** What are the default permission rules?
- **Q70.** How are bash resources derived?
- **Q71.** Which enums does a `PermissionOutcome` carry?
- **Q72.** How does a headless run handle an `ask` decision?
- **Q73.** How is a trailing ` *` in a rule pattern treated?
- **Q74.** What is deliberately *not* implemented in Sapiens?
- **Q75.** What is the secrets policy?
- **Q76.** What does the network policy require of `webfetch`?

### Operations & Roadmap (Q77–Q82)

- **Q77.** What observability ships in v1?
- **Q78.** What is the testing strategy and fixture format?
- **Q79.** Which roadmap and version boundaries are correct?
- **Q80.** What remains open for v1?
- **Q81.** What does the Decision Log status legend require?
- **Q82.** What guardrails does the agent persona carry?

---

## Foundations

### Q1. Which language and runtime does the project target?

- **A.** TypeScript on Bun
- **B.** Rust on the Bun runtime
- **C.** TypeScript on Node.js
- **D.** Go on Deno

<details><summary>Answer</summary>

**A.** TypeScript running on **Bun**.
</details>

### Q2. What are the two front-ends in v1?

- **A.** A web UI and an IDE plugin
- **B.** The headless CLI (`sapiens run`) and the interactive TUI (`sapiens`)
- **C.** The interactive TUI and a client/server daemon
- **D.** The headless CLI and an MCP server

<details><summary>Answer</summary>

**B.** The **headless CLI** (`sapiens run`) and the **interactive TUI** (`sapiens`).
</details>

### Q3. Which roadmap milestones ship in v1?

- **A.** M0–M4 only; everything from M4.4 onward is post-v1
- **B.** All of M0–M6
- **C.** M0–M4.10; M5 (extensibility) and M6 (server) remain
- **D.** M0–M5, including extensibility

<details><summary>Answer</summary>

**C.** v1 ships **M0–M4.10**: scaffold, read-only agent, TUI shell, act tools +
permissions, context, markdown, and the TUI readability/parity milestones (the
M4.5 sandbox landed and was later removed). **M5** and **M6** are the remaining
milestones; the split-footer `mini` mode is post-v1.
</details>

### Q4. Which of these is a stated non-goal for v1?

- **A.** Provider-agnostic model access
- **B.** Streaming tool-driven agent output
- **C.** Permission-gated side effects
- **D.** Windows-first support, a web UI/IDE plugins, cloud sync/teams, and multi-agent orchestration

<details><summary>Answer</summary>

**D.** No Windows-first support, no web UI/IDE plugins, no cloud sync/teams, and no
multi-agent orchestration. MCP, custom commands, skills, and plugins are post-v1;
`patch` and `task`/subagents are deferred to v2.
</details>

### Q5. What is the stated core flow of a task?

- **A.** prompt → plan/act loop → tool calls → verification → summary
- **B.** clone → index → embed → answer → commit
- **C.** plan → approve → patch → merge → push
- **D.** prompt → single model call → diff → commit

<details><summary>Answer</summary>

**A.** Section 3 states the core flow as `prompt -> plan/act loop -> tool calls -> verification -> summary`.
</details>

---

## Architecture

### Q6. Which set lists the six Bun workspace packages?

- **A.** `core`, `tools`, `providers`, `config`, `cli`, `tui`, `server`
- **B.** `core`, `tools`, `providers`, `config`, `cli`, `tui`
- **C.** `core`, `agents`, `tools`, `config`, `cli`, `tui`
- **D.** `core`, `tools`, `models`, `config`, `cli`, `tui`

<details><summary>Answer</summary>

**B.**

- `core` — agent loop, session store, permission engine, prompt builder, EventBus
- `tools` — tool definitions + implementations
- `providers` — AI SDK wiring, model registry, capability metadata
- `config` — schema + loaders
- `cli` — arg parsing, headless run, plain streaming renderer
- `tui` — OpenTUI + Solid.js view layer
</details>

### Q7. Is v1 a single process or client/server, and what changes later?

- **A.** Client/server from day one, with the TUI as the first client
- **B.** Two processes: one for the agent, one for the renderer
- **C.** Single process in v1; M6 replaces it with a client/server split
- **D.** A long-running daemon in v1, with front-ends connecting over a socket

<details><summary>Answer</summary>

**C.** **Single process in v1.** It is explicitly temporary: M6 replaces it with a
client/server split, and the EventBus + view-only front-ends exist so the core
can move behind a protocol without rewriting UI code.
</details>

### Q8. What rule keeps front-ends decoupled from the agent?

- **A.** Front-ends may import `core` internals as long as they don't mutate state
- **B.** Front-ends share global state with `core` through a singleton
- **C.** Front-ends own the agent loop and hand results to `core`
- **D.** Front-ends are view-only: they emit user intents and subscribe to typed `EventBus` events

<details><summary>Answer</summary>

**D.** Front-ends are **view-only**: they emit user intents and subscribe to typed
`EventBus` events. No agent/business logic lives in a renderer.
</details>

### Q9. What does `core` depend on in the layer diagram?

- **A.** `tools` (the eight tools), `providers` (adapters + model registry), and `config` (layered, zod-validated)
- **B.** Only `providers`; `tools` and `config` are leaf modules the TUI loads directly
- **C.** A server protocol and a database
- **D.** The TUI and CLI renderers, which it imports for output

<details><summary>Answer</summary>

**A.** `core` (agent loop, session, permissions) sits above `tools`, `providers`, and `config`, and emits to the EventBus. `tui` and `cli` are sibling views over the same core — never the other way around.
</details>

---

## Agent Loop

### Q10. What is a *turn* vs. a *step*?

- **A.** A turn is one model call; a step is one user prompt
- **B.** A turn is one user prompt driven to completion; a step is one model call
- **C.** A turn is a tool call; a step is a model call
- **D.** A turn is a whole session; a step is one message

<details><summary>Answer</summary>

**B.** A **turn** is one user prompt driven to completion. A **step** is one model
call; it may contain text, reasoning, and N tool calls whose results feed the next
step.
</details>

### Q11. Do we start with the AI SDK's built-in multi-step mode or a manual loop?

- **A.** Manual outer loop from day one, for full step-level control
- **B.** Both, running in parallel until one wins
- **C.** Built-in multi-step first, using its step/stop hooks; refactor only if insufficient
- **D.** No multi-step at all; one tool call per turn

<details><summary>Answer</summary>

**C.** **Built-in multi-step first**, using its step/stop hooks for budgets,
compaction, and loop detection. Refactor to a manual outer loop only if those
hooks prove insufficient.
</details>

### Q12. What happens at the step limit?

- **A.** At 10 steps the turn aborts with an error
- **B.** At 50 steps the loop silently continues
- **C.** There is no step limit
- **D.** At 25 steps the turn pauses, summarizes progress, and asks the user

<details><summary>Answer</summary>

**D.** At **25 steps** the turn pauses, summarizes progress, and asks the user to
continue or stop. Cost and wall-clock budgets are **off** by default.
</details>

### Q13. When does compaction trigger, and what must it preserve?

- **A.** At ~85% of the window, keeping recent turns and tool pairs, preserving file paths, decisions, tests run, and open tasks
- **B.** At 50% of the window, keeping only the system prompt
- **C.** At 100% of the window, dropping tool results silently
- **D.** Never; the user runs `/compact` manually

<details><summary>Answer</summary>

**A.** At **~85% of the model window**, the model summarizes older turns into a
synthetic message while keeping recent turns and tool pairs intact. It must
preserve **file paths, decisions, tests run, and open tasks**.
</details>

### Q14. What is the doom-loop guard?

- **A.** The same tool repeating twice is denied outright
- **B.** The same tool with the same arguments repeating **3 times** stops the turn and asks the user
- **C.** Five repeats abort the whole session
- **D.** Repeats only produce a warning; the loop never stops

<details><summary>Answer</summary>

**B.** If the same tool with the same arguments repeats **3 times**, stop and ask
the user.
</details>

### Q15. How are tool calls ordered?

- **A.** All tools are serialized through one queue
- **B.** All tools run in parallel
- **C.** Read-only tools run in parallel; side-effecting tools are serialized through one queue
- **D.** Tool order is whatever the provider returns

<details><summary>Answer</summary>

**C.** **Read-only tools run in parallel; side-effecting tools are serialized**
through a single queue so permission prompts and mutations never interleave.
</details>

### Q16. How are permission denials and tool failures handled?

- **A.** They abort the turn immediately
- **B.** They are silently dropped from the transcript
- **C.** They are retried three times, then the turn aborts
- **D.** They are returned as tool results so the model can adapt; fatal auth/config errors abort with an actionable message

<details><summary>Answer</summary>

**D.** They are returned as **tool results** ("denied" or structured error) so the
model can adapt; they do not abort the turn. Fatal auth/config errors do abort
with an actionable message.
</details>

### Q17. Is mid-turn steering in v1?

- **A.** No — it is deferred to post-v1; input queues until the turn ends
- **B.** Yes, input interrupts the current step
- **C.** Only when `--yes` is passed
- **D.** Yes, but it aborts and restarts the turn

<details><summary>Answer</summary>

**A.** No — it is **deferred to post-v1**. Input queues until the turn ends.
</details>

### Q18. Which sequence is emitted during a step?

- **A.** `step.start` → `tool.start` → `text.delta` → `usage` → `turn.finish`
- **B.** `step.start` → `text.delta` / `reasoning.delta` → `tool.start` → `permission.request` → `tool.end` → `usage` → `step.finish`, with `turn.finish` at the end of the turn
- **C.** `message.start` → `message.delta` → `message.finish`
- **D.** `permission.request` → `step.start` → `tool.end` → `usage`

<details><summary>Answer</summary>

**B.** Per-step events: `step.start`, `text.delta`, `reasoning.delta`, `tool.start`, `permission.request`, `tool.end`, `usage`, `step.finish`, then `turn.finish`.
</details>

### Q19. Which stop conditions are active by default?

- **A.** A 10-minute wall-clock limit and 85% compaction
- **B.** A $5 cost budget and the 25-step pause
- **C.** Only the 25-step pause and the ~85% compaction threshold; cost and wall-clock budgets are off
- **D.** All four: steps, context, cost, and wall clock

<details><summary>Answer</summary>

**C.** Cost and wall-clock budgets are **off** by default; the 25-step pause and the ~85% compaction threshold are the only automatic limits.
</details>

### Q20. What are the message "parts"?

- **A.** `text`, `image`, `audio`, `video`
- **B.** `role`, `content`, and `tool_calls`
- **C.** `prompt`, `completion`, and `metadata`
- **D.** `text`, `reasoning`, `tool-call`, `tool-result`, `usage`, `error`

<details><summary>Answer</summary>

**D.** Messages mirror opencode's "parts": `text`, `reasoning`, `tool-call`, `tool-result`, `usage`, `error`, stored as ordered parts per message so clients render incrementally and sessions replay.
</details>

### Q21. How are provider and tool errors handled?

- **A.** Transient provider errors retry with backoff; tool failures return structured `tool-result` errors; fatal auth/config errors abort with an actionable message
- **B.** Every error aborts the turn with a stack trace
- **C.** All errors are swallowed and the model is asked to continue
- **D.** Provider errors retry indefinitely until they succeed

<details><summary>Answer</summary>

**A.** Transient provider errors retry with backoff; tool failures return structured `tool-result` errors; a denial returns a "denied" tool result; fatal auth/config errors abort with an actionable message.
</details>

### Q22. What does `Ctrl-C` do mid-turn?

- **A.** Quits the app and discards partial state
- **B.** Aborts the stream cleanly and kills the tool process group, persisting partial state
- **C.** Queues the keystroke as mid-turn steering
- **D.** Clears only the input editor

<details><summary>Answer</summary>

**B.** `Ctrl-C` aborts cleanly — abort the stream, kill the tool process group — and persists partial state. Mid-turn steering is separate and deferred to post-v1.
</details>

---

## Tools, Providers, Sessions, Config

### Q23. Which set is the eight v1 tools?

- **A.** `read`, `write`, `edit`, `bash`, `grep`, `webfetch`, `todo`, `mcp`
- **B.** `read`, `write`, `edit`, `bash`, `glob`, `grep`, `patch`, `task`
- **C.** `read`, `write`, `edit`, `bash`, `glob`, `grep`, `webfetch`, `todo`
- **D.** `read`, `edit`, `bash`, `glob`, `grep`, `webfetch`, `todo`, `search`

<details><summary>Answer</summary>

**C.** `read`, `write`, `edit`, `bash`, `glob`, `grep`, `webfetch`, `todo`.
Deferred to **v2**: `patch` (unified diff) and `task` (subagent delegation).
</details>

### Q24. Which provider layer, adapters, and default-model rule did we choose?

- **A.** LangChain; the default model is always Claude
- **B.** Hand-rolled HTTP clients per provider; the default comes from an env var
- **C.** The Vercel AI SDK only for OpenAI; the default is the cheapest model
- **D.** The Vercel AI SDK with Anthropic/OpenAI/Google + `openai-compatible` adapters; the default is the first configured provider, prompting once and persisting if several exist

<details><summary>Answer</summary>

**D.** The **Vercel AI SDK**, with adapters for Anthropic, OpenAI, Google, and a
generic `openai-compatible` endpoint. The default model is the **first configured
provider**; if more than one is configured, prompt once and persist the choice.
Model metadata ships as a bundled, overridable `models.json`.
</details>

### Q25. Where are sessions stored and how long are they kept?

- **A.** User-global JSONL at `~/.local/share/sapiens/sessions/<id>.jsonl`, kept forever
- **B.** In memory only; nothing is persisted
- **C.** JSONL inside the project's `.sapiens/` directory, capped at 100
- **D.** SQLite at `~/.config/sapiens/sessions.db`, pruned after 30 days

<details><summary>Answer</summary>

**A.** User-global JSONL at `~/.local/share/sapiens/sessions/<id>.jsonl`. Sessions
are kept **forever** (no auto-prune); users delete them manually.
</details>

### Q26. What are the config files, and where do TUI preferences go?

- **A.** A single global `config.toml` that also holds theme, reduced motion, and mouse settings
- **B.** Layered JSONC: `~/.config/sapiens/config.jsonc` + project `sapiens.jsonc`; TUI prefs live separately in `~/.config/sapiens/tui.json`
- **C.** YAML config plus a `tui` key inside `config.jsonc`
- **D.** Environment variables only

<details><summary>Answer</summary>

**B.** Behavior config is JSONC: `~/.config/sapiens/config.jsonc` (global) and
`sapiens.jsonc` (project), layered with defaults, env (`SAPIENS_*`), and CLI
flags. TUI preferences (theme, reduced motion, mouse) live separately in
`~/.config/sapiens/tui.json`.
</details>

### Q27. What does `--json` emit, and what are the exit codes?

- **A.** A single JSON object at the end; exit codes `0`/`1`/`2`
- **B.** NDJSON events; exit codes `0`/`1`/`2`/`3`
- **C.** NDJSON events mirroring the EventBus; `0` success, `1` any failure
- **D.** Pretty-printed JSON of the final answer; always exits `0`

<details><summary>Answer</summary>

**C.** `--json` emits **NDJSON events** mirroring the EventBus. Exit codes are
minimal: `0` success, `1` any failure (including denied, aborted, or
limit-reached).
</details>

### Q28. In what order are config layers applied?

- **A.** Global → defaults → project → env → CLI flags
- **B.** Defaults → project → global → env → CLI flags
- **C.** Env → CLI flags → defaults → global → project
- **D.** Defaults → global → project → env (`SAPIENS_*`) → CLI flags

<details><summary>Answer</summary>

**D.** Layered, later-wins: defaults (code) → `~/.config/sapiens/config.jsonc` → project `sapiens.jsonc` → env vars → CLI flags. Invalid config fails fast with a readable error.
</details>

### Q29. What does every tool definition consist of?

- **A.** Name, description, zod input schema, `execute`, and metadata (`readOnly`, `needsPermission`, `pathParams`)
- **B.** A JSON schema plus a REST endpoint
- **C.** A name, a prompt snippet, and a shell command template
- **D.** A class with lifecycle hooks and a permission callback

<details><summary>Answer</summary>

**A.** Each tool is name, description, zod input schema, `execute`, and metadata (`readOnly`, `needsPermission`, `pathParams`). Tools are plain functions with no agent-specific global state.
</details>

### Q30. What does the model registry store, and what is it used for?

- **A.** Only the model id and provider name
- **B.** id, provider, context window, tools/vision support, pricing, and default — used for budgeting, compaction thresholds, and cost display
- **C.** Weights and tokenizer paths
- **D.** Endpoint URLs and API keys

<details><summary>Answer</summary>

**B.** The registry carries id, provider, context window, tool/vision support, pricing, and default. It drives budgeting, compaction thresholds, and cost display, and ships as a bundled, overridable `models.json`.
</details>

### Q31. How does the provider layer normalize results and errors?

- **A.** Pass raw provider payloads through verbatim with no taxonomy
- **B.** Normalize only total token count and collapse every error into "provider error"
- **C.** Normalize input/output/cached tokens and map errors to auth, rate-limit, context-overflow, and network
- **D.** Normalize cost only; errors are forwarded unchanged

<details><summary>Answer</summary>

**C.** Usage is normalized (input/output/cached tokens) and provider errors map to a common taxonomy: auth, rate-limit, context-overflow, network.
</details>

### Q32. How do you resume a session from the CLI?

- **A.** Sessions cannot be resumed
- **B.** `--resume <id>` only
- **C.** `--last` and `--fork`
- **D.** `--session <id>`, or `--continue` for the latest

<details><summary>Answer</summary>

**D.** `--session <id>` for a specific session, or `--continue` for the latest.
</details>

### Q33. Which flag set belongs to `sapiens run`?

- **A.** `--model`, `--provider`, `--yes`, `--json`, `--session`/`--continue`, `--cwd`, `--debug`
- **B.** `--model`, `--yes`, `--output`, `--session`
- **C.** `--provider`, `--config`, `--verbose`, `--timeout`
- **D.** `--json`, `--quiet`, `--max-steps`, `--allow`

<details><summary>Answer</summary>

**A.** `sapiens run "<prompt>" [--model M] [--provider P] [--yes] [--json] [--session ID | --continue] [--cwd DIR] [--debug]`.
</details>

### Q34. How does the headless renderer split its streams?

- **A.** Everything to stdout
- **B.** Assistant text and compact tool activity to stderr; the final answer to stdout
- **C.** Everything to stderr
- **D.** Final answer to a file, logs to stdout

<details><summary>Answer</summary>

**B.** It streams assistant text and compact tool activity to **stderr**, with the **final answer on stdout**, so `sapiens run` stays pipeable.
</details>

### Q35. What happens in a non-interactive run without `--yes`?

- **A.** The run waits indefinitely for input
- **B.** Prompts are silently auto-approved
- **C.** Permission prompts fall back to deny / fail fast, and the run exits nonzero when anything is denied
- **D.** It switches to the TUI automatically

<details><summary>Answer</summary>

**C.** Without `--yes`, non-interactive permission prompts fall back to deny (or fail fast), and a denial exits nonzero.
</details>

### Q36. How are large tool outputs handled in context?

- **A.** The session file is rewritten into a single summary message
- **B.** Every tool output is kept verbatim forever
- **C.** Only assistant text is pruned
- **D.** Large outputs (e.g. huge file reads) are dropped behind references where possible

<details><summary>Answer</summary>

**D.** Pruning drops large tool outputs behind references where possible; compaction at ~85% handles the rest.
</details>

---

## Terminal UI

### Q37. What is the TUI stack?

- **A.** OpenTUI rendered with Solid.js
- **B.** neo-blessed with a custom layout engine
- **C.** Ink rendered with React
- **D.** A Python Textual app behind a bridge

<details><summary>Answer</summary>

**A.** **OpenTUI** rendered with **Solid.js** (chosen over Ink and neo-blessed).
The normal TUI leaves OpenTUI's `screenMode` unset, so the `alternate-screen`
default applies.
</details>

### Q38. What screen and scrollback model does normal mode use, and where does the hybrid model live?

- **A.** Native terminal scrollback; the alternate screen is reserved for mini mode
- **B.** Alternate screen with an internal scrollbox; the hybrid commit-on-complete model is the post-v1 mini mode
- **C.** The primary buffer in both modes, with no scrollbox
- **D.** `split-footer` in normal mode; alternate screen in mini mode

<details><summary>Answer</summary>

**B.** Normal mode uses the **alternate screen** with the whole transcript in an
**internal scrollbox**; the app owns scrolling, search, and copy. The **hybrid
commit-on-complete** model (finished turns printed to native scrollback) is
reserved for the post-v1 **mini mode**, which uses OpenTUI's `split-footer`.
</details>

### Q39. How is large tool output handled?

- **A.** The full output is dumped into the transcript
- **B.** Truncate in the card with no way to see the rest
- **C.** Truncate in the card (2k lines / 50KB) with "show full" opening a modal pager that reuses the transcript keymap
- **D.** Write it to a temp file and open `$EDITOR`

<details><summary>Answer</summary>

**C.** Truncate inside the card (**2k lines / 50KB**) with a "show full" action that
opens a **modal pager**. The pager **reuses the transcript keymap** (including
`Ctrl-F` search).
</details>

### Q40. What theme scope and `auto` fallback did we choose?

- **A.** Built-in light and dark palettes with `auto`, falling back to light
- **B.** A single dark palette, no `auto` detection
- **C.** Custom user themes ship in v1, with `auto` falling back to dark
- **D.** Built-in light and dark palettes with `auto`, falling back to dark

<details><summary>Answer</summary>

**D.** Built-in **light and dark** palettes with `auto` detection; custom themes are
deferred. If detection fails, **assume dark**. `NO_COLOR`, reduced motion, and a
contrast check are respected.
</details>

### Q41. Which key set and slash-command set are confirmed for v1?

- **A.** `Enter` send, `Shift+Enter` newline, `Ctrl-C` abort, `Ctrl-D` quit, `Esc` cancel, `Tab` complete, `Ctrl-F` search — with `/model`, `/provider`, `/new`, `/sessions`, `/compact`, `/theme`, `/help`, `/quit`
- **B.** `Enter` send, `Ctrl-J` newline, `Ctrl-C` quit, `Ctrl-F` search — with `/new`, `/clear`, `/help`, `/quit` only
- **C.** `Ctrl-Enter` send, `Ctrl-C` abort, `Ctrl-P` search — with `/model`, `/init`, `/help`, `/quit`
- **D.** `Enter` send, `Shift+Enter` newline, `Ctrl-C` quit, `Esc` search — with `/new`, `/theme`, `/help`

<details><summary>Answer</summary>

**A.** Keys: `Enter` send, `Shift+Enter` newline, `Ctrl-C` abort, `Ctrl-D` quit, `Esc`
cancel, `Tab` complete, `Ctrl-F` search.

Slash commands: `/model`, `/provider`, `/new`, `/sessions`, `/compact`, `/theme`,
`/help`, `/quit`.
</details>

### Q42. Which regions make up the layout?

- **A.** A single full-height transcript with no live region
- **B.** Transcript viewport (internal scrollbox), live region, status bar, and hint bar; modals are overlays inside the alternate screen
- **C.** Separate OS windows per region
- **D.** Native scrollback with a committed-output footer

<details><summary>Answer</summary>

**B.** Transcript viewport (internal scrollbox), the live region for the active turn, a status bar (model/provider, session, cwd + branch, tokens/cost), and a contextual hint bar. Modals never take over the transcript or the primary buffer.
</details>

### Q43. Which keys does the inline permission modal use?

- **A.** `a` approve, `d` deny, `s` save
- **B.** `Enter` approve, `Esc` deny, `Tab` always
- **C.** `y` approve, `n` deny, `a` always-allow
- **D.** Numbered choices `1` / `2` / `3`

<details><summary>Answer</summary>

**C.** On `permission.request` the modal previews the command/path/diff and uses `y` approve, `n` deny, `a` always-allow (map to `once` / `reject` / `always`).
</details>

### Q44. What is the follow/scroll behavior?

- **A.** Freeze permanently after the first manual scroll
- **B.** Always jump to the newest output
- **C.** Never auto-scroll, even on send
- **D.** Sticky to the bottom while streaming; if the user scrolls up, freeze and show a "↓ new output" jump affordance — never yank the viewport

<details><summary>Answer</summary>

**D.** Sticky to the bottom; scrolling up freezes the view and shows a "↓ new output" affordance. The viewport is never yanked.
</details>

### Q45. How does copy work in the TUI?

- **A.** Renderer selection across the transcript plus an OSC 52 "copy" action for the live region and tool cards
- **B.** Only the terminal's own Cmd-C selection
- **C.** Writes the selection to a temp file and prints the path
- **D.** Via a native clipboard module

<details><summary>Answer</summary>

**A.** Renderer selection across the transcript, plus an **OSC 52** copy action for the live region and tool cards. The app owns selection and copy.
</details>

### Q46. In M4.4, which transcript content renders as markdown?

- **A.** Everything in the transcript
- **B.** Assistant text (streaming and completed); user messages, reasoning, tool cards, notices, and errors stay plain text
- **C.** Only completed turns; streaming text stays plain
- **D.** Markdown applies to the headless renderer, not the TUI

<details><summary>Answer</summary>

**B.** Only assistant text goes through OpenTUI's `MarkdownRenderable`; everything else stays plain text. The milestone is TUI-only — the headless renderer keeps emitting plain text and NDJSON.
</details>

### Q47. What keeps streaming markdown stable?

- **A.** The whole transcript is re-parsed per delta
- **B.** The renderable is remounted on every delta
- **C.** The transcript list uses `<Index>` (not `<For>`) so the renderable updates in place, and markdown is wrapped in Solid's `ErrorBoundary`
- **D.** `<For>` keys are derived from the delta count

<details><summary>Answer</summary>

**C.** `<Index>` keeps the existing markdown renderable and highlighter alive across deltas (in-place updates instead of remounting), and `ErrorBoundary` falls back to plain text on failure. No new dependencies — OpenTUI 0.9.9 already ships the primitives.
</details>

### Q48. What are the sidebar and indentation numbers?

- **A.** The sidebar is hidden unless `--sidebar` is passed
- **B.** A 30-column sidebar appears above 100 columns; body text at column 2
- **C.** The sidebar is always visible at 60 columns
- **D.** A 42-column sidebar appears when the terminal is wider than 120 columns; body text at column 5, tool cards at column 8, with a 2-column viewport inset

<details><summary>Answer</summary>

**D.** 2-column viewport inset, body at column 5, tool cards at column 8, and a **42-column** right sidebar above **120** columns, matching OpenCode's breakpoint.
</details>

### Q49. How do completed tool calls render after M4.9?

- **A.** Successful calls collapse to a title row plus duration; `Ctrl-O` expands everything; failed calls keep a short preview
- **B.** Every call keeps its full output
- **C.** Only failures collapse
- **D.** Collapsed rows cannot be expanded

<details><summary>Answer</summary>

**A.** Successful calls collapse to title + duration (matching opencode's default), `Ctrl-O` still expands, and failed calls keep a short preview because the error text is the point of the card.
</details>

### Q50. How does `/new` differ from `/clear`?

- **A.** They are aliases for the same action
- **B.** `/new` rotates to a fresh session — clears the transcript, resets the token/cost footer, starts a new JSONL file, forgets session grants — and is refused while a turn is running; `/clear` only clears the view
- **C.** `/new` clears the view; `/clear` rotates the session
- **D.** `/new` deletes the previous session file from disk

<details><summary>Answer</summary>

**B.** `/new` starts a fresh conversation in place: new transcript, new JSONL session file, fresh permission grants, repointed resume command. It is ignored while a turn is running. `/clear` only clears the view.
</details>

### Q51. What happened to the sandbox seam?

- **A.** It is still the primary containment for `bash`
- **B.** It was removed: no `Sandbox` type, `ToolContext.sandbox`, `AgentRunOptions.sandbox`, or `sandbox` config; `bash` spawns directly
- **C.** It only moved from `@sapiens/tools` to `@sapiens/core`
- **D.** It now confines `read` and `edit` instead of `bash`

<details><summary>Answer</summary>

**B.** The M4.5 `Sandbox` seam (Seatbelt/bubblewrap behind `createSandbox`, plus
`sandbox.mode`/`network` config and `ToolContext.sandbox`) was deleted. There is
no sandbox type, config, or CLI wiring today; `bash` spawns directly. The rule
engine and approvals are the remaining containment, and reintroducing OS
confinement is post-v1.
</details>

---

## Permissions & Security

### Q52. What is the default permission posture, and which product does it mimic?

- **A.** Allow everything; mutations are only audited
- **B.** Read-only in v1; all writes are denied
- **C.** Deny by default everywhere, including in-workspace reads
- **D.** opencode-style: base allow `*`, so everything is auto-allowed except `.env` reads and `read`/`edit` paths outside `cwd`, which ask

<details><summary>Answer</summary>

**D.** It mimics **opencode**: the base rule allows everything (`*` on `*`), with
default `read *.env` rules asking (`.env.example` allowed). A default
`external_directory` ask rule follows the catch-all allow, so any `read`/`edit`
path outside `cwd` asks. There is no OS sandbox.
</details>

### Q53. Which statement matches the rule engine semantics?

- **A.** Last match wins; no match means ask; wildcards apply to action and resource; multi-resource combines as `deny > ask > allow`
- **B.** The most specific rule wins; no match means allow
- **C.** First match wins; no match means deny
- **D.** Rules are regular expressions evaluated in declaration order

<details><summary>Answer</summary>

**A.** Opencode-style ordered `{ action, resource, effect }` rules; **last match
wins**; no match means **ask**. Wildcards are `*` (any chars incl. `/`) and `?`
(one char), and they apply to both `action` and `resource`. `read`, `edit`, and
`external_directory` match case-insensitively on macOS/Windows. Multi-resource
operations: any `deny` denies, else any `ask` asks, else allow.
`external_directory` gates both `read` and `edit` paths outside `cwd`.
</details>

### Q54. What does `--yes` do — and not do?

- **A.** Skips all permission checks, including configured denies
- **B.** Auto-approves `ask` decisions but never overrides `deny`
- **C.** Only auto-approves `bash`; other tools still prompt
- **D.** Disables the rule engine for the session

<details><summary>Answer</summary>

**B.** It **auto-approves `ask` decisions but never overrides `deny`**. Configured
denies stay enforced in non-interactive runs. There is no "skip everything" flag
in v1.
</details>

### Q55. What are the grant scopes, and what does "reject" do?

- **A.** `always` writes project-durable grants to disk; `reject` closes the engine
- **B.** `once` / `session` / `project`, where `reject` rejects only the current request
- **C.** `once` / `always` / `reject`, where `always` stores the `save` patterns as grants persisted in the session JSONL, and `reject` rejects every pending request
- **D.** `once` only; there is no reject choice

<details><summary>Answer</summary>

**C.** Grants are `once` or `always` only; `always` stores the request's
tool-supplied `save` patterns as `approval` records in the session JSONL, reloaded
when the session reopens (project-durable grants deferred). **Reject** rejects the
current request and every other pending request, optionally carrying a `message`.
</details>

### Q56. What is the bash-guard policy, and what is the OS sandbox status?

- **A.** A built-in deny list of dangerous commands plus approvals; sandbox active
- **B.** Approvals only, with no extra built-in deny list; the OS sandbox was removed
- **C.** No approval gate at all; sandbox at M3
- **D.** Approvals only, with no extra built-in deny list; sandbox at M4.5

<details><summary>Answer</summary>

**B.** **Approvals only** — no extra built-in deny list; commands are gated by the
rule engine and approvals. Process groups are killed on timeout/abort, output is
capped, and secrets are redacted. The **OS sandbox** landed as M4.5 and was later
**removed**; the rule engine is the only containment now.
</details>

### Q57. Where does the permission engine live, and why is it not its own package?

- **A.** In `packages/core/src/permissions.ts`; a separate package would only add a layer, and extraction waits for the M6 service boundary
- **B.** In a dedicated `@sapiens/permissions` package, so it can be reused
- **C.** In `@sapiens/tools`, next to the sensitive-path checks
- **D.** In the TUI, because it renders the approval modals

<details><summary>Answer</summary>

**A.** It lives in `packages/core/src/permissions.ts`. Rule types and defaults come
from `@sapiens/config`. A separate package would add a layer between that
dependency and `core` with no reuse today; extract it only when the M6
client/server split gives it a service boundary.
</details>

### Q58. How do action and resource wildcards behave, and which actions ignore case?

- **A.** `*` stops at `/`; every action matches case-sensitively
- **B.** `*` matches any characters including `/` and `?` matches one, on both action and resource; `read`, `edit`, and `external_directory` are case-insensitive on macOS/Windows
- **C.** `*` and `?` work on `resource` only; all matching is case-sensitive
- **D.** Patterns are regexes, and paths are matched as prefixes

<details><summary>Answer</summary>

**B.** Ordered `{ action, resource, effect }` rules; **last match wins**; no match
means **ask**. Both `action` and `resource` accept `*` (any characters, including
`/`) and `?` (one character). Requests use concrete action names, but rules can
use patterns such as `*` or `rea?`. `read`, `edit`, and `external_directory`
match case-insensitively on macOS/Windows; paths normalize `\` to `/` and match
whole.
</details>

### Q59. What is the difference between policy `override` and `fallback`?

- **A.** `override` replaces the base rules; `fallback` merges them
- **B.** They are two names for the same operation
- **C.** `override` appends later last-match-wins layers; `fallback` pairs a base with a secondary that can settle an `ask`, while the base's `allow`/`deny` always win
- **D.** `fallback` is evaluated before `override`

<details><summary>Answer</summary>

**C.** `override` appends later last-match-wins layers (defaults → global → project →
env → flags). `fallback` pairs a base policy with a secondary: the secondary can
settle an `ask`, but an `allow` or `deny` from the base always wins. The engine
builds its base from the merged rules and applies session grants as a fallback.
</details>

### Q60. Which fields does a permission request carry?

- **A.** `tool`, `args`, and an `approved` boolean
- **B.** Only `action`, `resource`, and `effect`
- **C.** `sessionID`, `action`, `resources[]`, and `save`
- **D.** `tool`, `action`, `resources[]`, optional `path`, `save`, `metadata`, and `source { type: "tool", id, messageID }`

<details><summary>Answer</summary>

**D.** `tool`, `action`, `resources[]`, optional `path`, `save`, `metadata`, and
`source { type: "tool", id, messageID }`. `resources` is the canonical list;
`path` drives the `external_directory` check for `read`/`edit`; `save` holds the
patterns an `always` approval may store; `source.messageID` groups requests from
one `runAgent` call for auditing.
</details>

### Q61. Which sequence is the decision pipeline?

- **A.** Config rules → external-directory check → `deny > ask > allow` → session grants → auto mode / pending request
- **B.** Session grants → config rules → auto mode → pending request
- **C.** Auto mode → config rules → session grants → pending request
- **D.** Sensitive-path check → config rules only

<details><summary>Answer</summary>

**A.**

1. Evaluate every resource against the config policy.
2. For a `read`/`edit` with a `path` outside `cwd`, add the `external_directory`
   rule's effect.
3. Combine with `deny > ask > allow`.
4. If the result is still `ask`, try session grants.
5. Then apply auto mode; otherwise create a pending request.

There are no hard-coded sensitive-path checks; `.env` reads are ordinary default
rules.
</details>

### Q62. How do session grants work, and what must they cover?

- **A.** They are normal allow rules that apply at any point and can override a `deny`
- **B.** They are built from `save` patterns, persisted per session and fallback-only, and must match every asking resource plus `path`
- **C.** They are written to project config and shared across all sessions
- **D.** They are stored in `config.jsonc` under `permissions`

<details><summary>Answer</summary>

**B.** A grant is an allow rule built from the request's `save` patterns. Grants are
persisted as `approval` records in the session JSONL (reloaded on reopen) and are
fallback-only: they settle `ask` but never override `allow` or `deny`. A grant
must match **every** asking resource (plus `path` when present); a partial match
leaves the request at `ask`. If `save` is missing or empty, `always` stores
nothing.
</details>

### Q63. Which description matches the pending request registry?

- **A.** `ask()` blocks until the user answers
- **B.** `close()` rejects pending requests but leaves the engine usable
- **C.** `ask()` returns `{ id, effect, outcome }` with `per_<n>` ids; `rejectPending()` rejects all but keeps the engine open; `close()` rejects all and makes later asks fail closed
- **D.** Ids are session-prefixed (`ses_<id>_per_<n>`) and shared across engines

<details><summary>Answer</summary>

**C.** `ask()` returns `{ id, effect, outcome }`. `allow`, rule `deny`, and auto mode
resolve immediately. `ask` registers a pending entry with an id like `per_<n>`
and emits `permission.request`. `reply(id, choice)` resolves it. `listPending()`
lists entries. `rejectPending()` rejects everything but keeps the engine open;
`close()` rejects everything and makes later asks fail closed with a deny.
</details>

### Q64. What does `reject` do to other pending requests?

- **A.** Every other pending request in the session is rejected too
- **B.** Nothing; reject is a plain deny with no side effects
- **C.** Only the request that was rejected
- **D.** Only requests in the same `source.messageID` batch

<details><summary>Answer</summary>

**A.** `reject` (and `rejectPending()`) rejects the current request and **every**
other pending request in the engine, optionally carrying a `message` that the
agent surfaces as a tool error. There is no per-batch cancellation anymore;
`close()` also rejects everything but additionally makes later asks fail closed.
</details>

### Q65. What exactly does an `always` reply do?

- **A.** It saves the `save` patterns as session grants, allows the current request, then re-evaluates and releases pending requests the new grants allow
- **B.** It converts the request into a `deny` for other batches
- **C.** It writes durable project grants to disk and allows everything for that tool
- **D.** It allows only the current request and queues a prompt for the next one

<details><summary>Answer</summary>

**A.** It saves the request's `save` patterns as session allow grants, resolves the
current request as allowed by the user, then re-evaluates all remaining pending
requests and releases the ones the new grants now allow. Unmatched pending
requests stay queued.
</details>

### Q66. Who emits permission events, and when are they suppressed?

- **A.** The engine emits on every decision, including immediate allows and rule denies
- **B.** The engine emits `permission.request` on pending creation and `permission.result` on reply, reject-all, release-on-always, and `rejectPending`; immediate `allow`, rule `deny`, and auto approvals emit nothing
- **C.** Only the TUI emits permission events; the engine is silent
- **D.** The engine emits `permission.asked` and `permission.replied`

<details><summary>Answer</summary>

**B.** The engine emits through an injected sink (`setEventSink`):
`permission.request` when a pending request is created (including optional
`save`), and `permission.result` on reply, reject-all, release-on-always, and
`rejectPending` (including `approval`, `approved`, and optional `message`).
Immediate `allow`, rule `deny`, and auto approvals do not emit. The agent installs
the sink per run and clears it in `finally`.
</details>

### Q67. What extra fields does the audit record include, and where does it go?

- **A.** Only the decision; it goes to stderr
- **B.** Nothing extra; v1 has no permission audit
- **C.** The matched rule, the request source, and metadata; the CLI appends them to the session JSONL via `onAudit`
- **D.** The full prompt and transcript; it goes to the trace file

<details><summary>Answer</summary>

**C.** Beyond `at`, `tool`, `action`, `resources`, `decision`, `approvedBy`, and
`reason`, the audit includes the **matched rule**, the request **source**, and
**metadata**. The CLI appends these records to the session JSONL through the
engine's `onAudit` callback.
</details>

### Q68. Which save patterns do tools propose?

- **A.** Every tool proposes `*` so `always` covers the whole session
- **B.** edit/write → the exact file only; webfetch → the exact URL; shell → the command prefix
- **C.** edit/write → `*`; webfetch → `*`; shell → `git *`
- **D.** edit/write → parent dir `dir/*` (or the file at a root); webfetch → origin and `origin/*`; shell → none

<details><summary>Answer</summary>

**D.** Edit/write propose the parent directory (`dir/*`, or the file at a root);
webfetch proposes the origin and `origin/*`; shell proposes nothing; other tools
propose nothing. `--yes` auto-approves `ask` decisions, including
external-directory and default `.env`-read asks, but **never overrides `deny`**.
</details>

### Q69. What are the default permission rules?

- **A.** Allow `read`/`glob`/`grep`/`edit`/`bash`/`todo`; ask `external_directory` and `webfetch`
- **B.** Allow everything (`*` on `*`), then ask for `.env` reads (`.env.example` allowed); external paths ask via a default `external_directory` rule
- **C.** Deny everything except reads
- **D.** Allow only the read-only tools and ask for `bash`/`edit`

<details><summary>Answer</summary>

**B.** `DEFAULT_PERMISSIONS` is `{ *: * } → allow`, then `external_directory *`
→ ask, then `read *.env` → ask, `read *.env.*` → ask, and `read *.env.example` →
allow. External `read`/`edit` paths ask because the default `external_directory`
rule overrides the catch-all allow. `webfetch` is allowed by the base rule.
</details>

### Q70. How are shell resources derived?

- **A.** Always the entire command string
- **B.** A quote-aware best-effort split on `;`, newlines, `&&`, `||`, `|`, and background `&`, with substitutions surfaced, heredocs opaque, and comments ignored; the whole command when no split occurs
- **C.** A full shell scanner with `cd` and directory inference
- **D.** Only the first token of the command

<details><summary>Answer</summary>

**B.** The scanner splits on top-level `;`, newlines, `&&`, `||`, `|`, and bare
`&`, keeps quoted separators literal, preserves redirections (`2>&1`, `&>`),
emits commands inside `$(...)`/backticks as extra resources, treats heredoc bodies
as opaque, and ignores `#` comments. With no split, the whole command is the single
resource.
</details>

### Q71. Which enums does a `PermissionOutcome` carry?

- **A.** `approvedBy`: `system` | `user`; `reason`: an arbitrary string
- **B.** `approvedBy`: `user` | `auto`; `reason`: `ask` | `deny`
- **C.** `approvedBy`: `rule` | `session` | `auto` | `user` | `reject`; `reason`: `rule` | `default` | `external` | `session` | `auto` | `rejected`; optional `message`
- **D.** `approvedBy`: `rule` | `user`; `reason`: `allow` | `deny`

<details><summary>Answer</summary>

**C.** `effect` is `allow` | `deny`; `approvedBy` is `rule` | `session` | `auto` |
`user` | `reject`; `reason` is `rule` | `default` | `external` | `session` | `auto`
| `rejected` (there is no `sensitive` reason); an optional `message` carries
reject feedback. The same values appear in the audit record.
</details>

### Q72. How does a headless run handle an `ask` decision?

- **A.** Caches the outcome per tool for the session
- **B.** Blocks the engine until a TUI answers
- **C.** Immediately replies `reject`, so the run fails closed unless `autoApprove` is set
- **D.** Retries the request until it is approved

<details><summary>Answer</summary>

**C.** With no front-end attached, the agent calls `ask` and immediately replies `reject` when the effect is `ask`. Unattended runs therefore fail closed unless `autoApprove` (CLI `--yes`) is set.
</details>

### Q73. How is a trailing ` *` in a rule pattern treated?

- **A.** Literally: `git status *` does **not** match `git status`
- **B.** Optionally: a trailing ` *` also matches the command without arguments, like opencode
- **C.** `*` is only legal as the entire resource
- **D.** Patterns are regexes, so `*` means repetition

<details><summary>Answer</summary>

**B.** Sapiens matches opencode here: `git status *` also matches `git status`.
Path-action patterns additionally expand `~`, `~/`, `$HOME`, and `$HOME/`.
</details>

### Q74. What is deliberately *not* implemented in Sapiens?

- **A.** Ordered rules with last-match-wins
- **B.** Durable project-scoped approvals, an active `policies` engine, unattended rule sets, plugin permission hooks, and per-agent rule sets
- **C.** A pending request registry with ask/reply
- **D.** Session-persisted grants

<details><summary>Answer</summary>

**B.** Deferred: durable/project-scoped saved approvals (grants persist per session
only), an enforced `policies` hard-deny engine (`createNoopPolicyEngine` ignores
them), unattended rule sets and organization policies, plugin evaluate hooks,
per-agent/per-session rule sets, a full shell scanner with directory inference,
typed permission errors (`CorrectedError`; Sapiens carries a plain `message`),
extra opencode actions, and ACP/multi-client server permissions. Home expansion and
optional trailing ` *` are implemented now.
</details>

### Q75. What is the secrets policy?

- **A.** Only the model's own output is redacted
- **B.** Keys are stored in `sapiens.jsonc` so runs are reproducible
- **C.** Never log API keys; redact known secrets from tool output and events; don't store keys in project config; config files are `0600`
- **D.** Redaction happens only under `--debug`

<details><summary>Answer</summary>

**C.** Never log API keys, redact known secret values from tool output and events, never store keys in project config, and keep config files at `0600`. Audit records are redacted before persisting.
</details>

### Q76. What does the network policy require of `webfetch`?

- **A.** Private addresses are allowed but logged
- **B.** It is allowed by default with no address checks
- **C.** Only `https` URLs are capped; redirects are followed blindly
- **D.** It is allowed by default (gate with a rule); loopback/private/link-local addresses are blocked (SSRF), credentials are stripped, size and time capped, redirects re-checked, and fetched content is labelled untrusted

<details><summary>Answer</summary>

**D.** The base `*` rule allows `webfetch` by default (add an `ask`/`deny` rule to
gate it). It blocks loopback/private/link-local addresses (SSRF), strips
credentials, caps size and time, re-checks redirects, and labels fetched content
as untrusted data to reduce prompt injection.
</details>

---

## Operations & Roadmap

### Q77. What observability ships in v1?

- **A.** Structured logs, a per-session trace file (steps, tool calls, durations, tokens, cost), and a token/cost meter in the TUI
- **B.** Only `console.log` debugging behind `--debug`
- **C.** An OpenTelemetry exporter and a metrics server
- **D.** Nothing; observability is post-v1

<details><summary>Answer</summary>

**A.** Structured logs, a per-session trace file (steps, tool calls, durations,
tokens, cost), and a token/cost meter in the TUI status bar and on completion.
</details>

### Q78. What is the testing strategy and fixture format?

- **A.** End-to-end tests against real providers only
- **B.** Unit tests, AI SDK provider mocks, golden sessions stored as JSONL event parts, and TUI tests on a virtual terminal buffer; integration is opt-in and CI is hermetic via `bun test`
- **C.** Golden fixtures are snapshotted TUI screen images
- **D.** Integration tests against real providers run by default in CI

<details><summary>Answer</summary>

**B.** Unit tests, AI SDK provider mocks, golden sessions, and TUI tests rendered to a
virtual terminal buffer. Golden fixtures are **JSONL event parts** (opencode-like).
Integration tests against real providers are opt-in; CI is hermetic via `bun test`.
</details>

### Q79. Which roadmap and version boundaries are correct?

- **A.** M0–M6 all ship in v1, including the server protocol
- **B.** M0–M4 only through v1; M4.4 and later are post-v1
- **C.** M0 scaffold → M1 read-only agent → M2 TUI shell → M3 act tools + permissions → M4 context → M4.5 sandbox → … → M4.10; v1 ships M0–M4.10, with M5 extensibility and M6 server remaining
- **D.** M0–M3 ship in v1; act tools and permissions are post-v1

<details><summary>Answer</summary>

**C.** M0 scaffold → M1 read-only agent → M2 TUI shell (read-only, alternate screen)
→ M3 act tools + permissions → M4 context → **M4.5 sandbox (later removed)** → M5
extensibility → M6 server. v1 ships **M0–M4.10**; later milestones are post-v1.
The split-footer mini mode with commit-on-complete native scrollback is post-v1.
`patch` and `task`/subagents are v2.
</details>

### Q80. What remains open for v1?

- **A.** Whether compaction should be enabled at all
- **B.** Three: the TUI framework, the provider layer, and the config format
- **C.** The sandbox backend choice (Seatbelt vs bubblewrap)
- **D.** Nothing — all decisions are ratified; the remaining unknowns are implementation tasks, not choices

<details><summary>Answer</summary>

**D.** **None for v1.** The remaining unknowns are implementation tasks: the post-v1 OpenTUI committed-output spike for mini mode, compaction prompt/size tuning, and the standard details of NDJSON event names. New items are added here as **Proposed** and must be ratified.
</details>

### Q81. What does the Decision Log status legend require?

- **A.** Any new author default is written as **Proposed** and must be ratified before it reads as settled
- **B.** Author defaults are final once written down
- **C.** Only the user may add rows; authors may not propose
- **D.** Open questions are settled by majority vote

<details><summary>Answer</summary>

**A.** **Confirmed** = chosen by the user; **Proposed** = an author default awaiting ratification; **Open** = undecided. Any new author default is written as Proposed and must be ratified before it reads as settled.
</details>

### Q82. What guardrails does the agent persona carry?

- **A.** Always commit after tests pass
- **B.** Prefer reading before editing, never commit unless asked, stop and ask when a task is ambiguous or destructive
- **C.** Never ask questions; pick the most reasonable option
- **D.** Rewrite files wholesale rather than making minimal edits

<details><summary>Answer</summary>

**B.** Concise, direct, tool-first, and verifying with tests when possible. Guardrails: prefer reading before editing, never commit unless asked, and stop and ask when a task is ambiguous or destructive. Tool descriptions are treated as part of the prompt surface.
</details>

---

_Scoring guide (82 questions): 66+ correct = you can implement the next milestone.
49–65 = re-read the Decision Log and [PERMISSIONS.md](./PERMISSIONS.md). Below 49 =
read the green paper end to end before writing code._
