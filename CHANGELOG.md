# Changelog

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
