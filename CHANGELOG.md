# Changelog

## 2.4.0 — 2026-12-09

Align the policy and cost controls with Anthropic's published advisor tool guidance.

- Policy now states that the advisor takes no parameters and sees every tool call and
  result, adds the two measured timings (early call after orientation, final call
  after writes and test output), and warns that a passing self-test is not evidence
  the advice was wrong. Conflicts are reconciled in one more advisor call.
- The word limit is now a line addressed to the advisor in the user message, which is
  followed more reliably than a third-person instruction. `words` option, default 180.
- `maxUses` option caps advisor calls per session (default 8, 0 = unlimited).
- Documented the guidance we deliberately did not adopt: the mid-conversation nudge
  (+7pp on Haiku, no effect on Sonnet, negative on Opus) and the hard write checkpoint
  (over-calls on tasks that need no planning, ~4pp cost on browse-heavy work).

## 2.3.0 — 2026-12-09

Give the advisor the context the executor actually gathered. It has no tools, so a
thin transcript made it guess — it once recommended Go APIs (`http.Error`,
`http.StatusNotFound`) for a Node project.

- The transcript now includes tool calls and their outputs (2k chars per result,
  30k per transcript), so code the executor read is visible to the advisor.
- The advisor system prompt states plainly that it cannot read files or browse, and
  must ask for what is missing instead of assuming a language or framework.
- The injected policy tells the executor that context it did not gather is context
  the advisor does not have.
- `scripts/test-transcript.ts` covers tool rendering, inclusion/exclusion and
  truncation (8 cases); `bun run test` runs it with the advice-counter suite.

Measured on the same Node demo: before, advice was generic and named the wrong
stack; after, it names `src/server.js`/`createServer()` and reasons from the shell
probes the executor ran.

## 2.2.0 — 2026-12-09

A TUI part now shows how many times the advisor was consulted in the current session.

- Footer badge on `prompt.footer.status`: `1 advice`, `2 advices`, and so on.
- Counts both shapes: a tool part named `advisor` and an `execute` part whose code
  calls `tools.advisor()` (Code Mode). Searching for or mentioning "advisor" does not count.
- Counting lives in `src/advice-count.ts` so it is testable without a TUI
  (`bun run test`, 7 cases).
- Setup script installs `tui.tsx` and `advice-count.ts` beside `index.ts`; the plugin
  now reports `{ server: true, tui: true }` in the plugin list.

## 2.1.0 — 2026-12-09

Make executors actually consult the advisor without being told to in the prompt.

- The plugin registers a `context` hook that appends an advisor policy to every model
  request, so the timing rule ("before substantive work, when stuck, before declaring
  done") is part of the system prompt instead of only the tool description.
- Blind tests, no mention of the tool in the user prompt: before, both
  `deepseek-v4.1-flash` and `gpt-6.1-sol` skipped the advisor on substantive tasks;
  after, both call it, and a trivial read-only question still skips it.
- Opt out with `options.policy === false`; the tool and `/advisor` keep working.

## 2.0.0 — 2026-12-09

Port the **advisor** plugin to the OpenCode V2 plugin API (`@opencode/plugin`). V1 plugin implementations do not run in OpenCode 2.x. The `/btw` plugin is untouched and keeps its V1 implementation.

- `advisor` now default-exports `Plugin.define({ id, setup })` instead of returning a hooks object.
- The `advisor` tool registers through `ctx.tool.transform` and reads the transcript with `ctx.session.context`.
- Advisor calls use stateless generation (`ctx.experimental.generate.text`), so no ephemeral session is created and deleted per call.
- New `/advisor [provider/model|reset]` command shows or sets the advisor model at runtime. The choice is persisted with `ctx.storage` and validated against `ctx.model.list()`.
- `plugins` (not `plugin`) is the config key for the advisor plugin; delete the old tuple entry when upgrading.
- Setup script now installs the advisor plugin as `~/.config/opencode/plugins/advisor/index.ts`; it no longer touches `btw`.
- Advisor dependency is `@opencode/plugin`; the V1 packages remain for the unmodified `btw` part.
- The bundled `commands/btw.md` is unchanged.

## 1.2.1 — 2026-05-10

- Refactored model config from `config` hook to plugin entry tuple `options` parameter for both advisor and BTW plugins.
- Config format changed from `{ "advisor": { "model": "..." } }` to `["@u007/opencode-advisor", { "model": "..." }]` in `opencode.json`.
- Extracted shared model resolution into `applyModelOptions()` helper.

## 1.1.2 — 2026-05-06

- Version bump to resolve npm publish conflict (1.1.1 was already published).

## 1.1.1 — 2026-05-06

- Republish with no functional changes.

## 1.1.0 — 2026-05-06

- Configurable advisor provider/model. Defaults to `deepseek/deepseek-v4-pro`.
- Read from `opencode.json` via `advisor` block (`{ "advisor": { "model": "provider/model" } }` or split `providerID` / `modelID`).
- Override via env vars `OPENCODE_ADVISOR_MODEL` (supports `provider/model` form) and `OPENCODE_ADVISOR_PROVIDER`.
- Precedence: env var > `opencode.json` > default.
- Log the active provider/model on each advisor call.

## 1.0.1 — 2026-05-06

- Added debug logging of the input transcript sent to the advisor and the returned advice.

## 1.0.0 — 2026-05-06

- Initial release: first-class `advisor()` tool that forwards the session transcript to DeepSeek V4 Pro and returns concise strategic guidance.
