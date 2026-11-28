# Changelog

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
