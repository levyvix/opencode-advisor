# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this repo is

Fork of `u007/opencode-advisor`. Two plugins live in this package:

- **Advisor** — ported to the OpenCode **V2** plugin API (`@opencode/plugin`): `advisor` tool + `/advisor` command to pick the model.
- **BTW** — **unchanged from upstream**, still the V1 implementation (`@opencode-ai/plugin`, `command.execute.before`, `@opencode-ai/sdk`). V1 plugins do not load in OpenCode 2.x; this part is kept for OpenCode 1.x users but is not the focus of this fork.

Do not port, refactor, or extend `src/btw.ts` unless explicitly asked.

## Architecture (advisor)

- `src/advisor.ts` default-exports `Plugin.define({ id: "advisor", setup })`. Tool and command registrations happen inside `setup` and are scoped to the plugin lifetime.
- **Policy injection:** `ctx.session.hook("context", event => event.system.push({ type: "text", text: POLICY }))` adds the advisor timing rule to every model request. The tool description alone was not enough — blind tests showed executors skipping the tool on substantive tasks. Disable with `options.policy === false`.
- **Tool registration:** `ctx.tool.transform(editor => editor.add({ name: "advisor", input: {}, execute }))`. No arguments; the executor calls it autonomously per the tool description.
- **Transcript:** `ctx.session.context({ sessionID })` returns flat messages (`{ type: "user", text }`, `{ type: "assistant", content: [{ type: "text", text }] }`). The current message is filtered out by `context.messageID`.
- **Advisor call:** stateless `ctx.experimental.generate.text({ model, prompt })` (falls back to the deprecated `ctx.generate.text`). No session is created or deleted, and the advisor has no tools, so it cannot recurse.
- **Model resolution:** `/advisor <provider/model|reset>` command → `ctx.storage` key `model` → env vars → plugin options → `deepseek/deepseek-v4-pro`. `/advisor` validates against `ctx.model.list()` before saving; the tool reports a clear error when the configured model is unavailable.
- **Env:** `OPENCODE_ADVISOR_MODEL="provider/model"` or `OPENCODE_ADVISOR_PROVIDER` + `OPENCODE_ADVISOR_MODEL`.
- **Options:** `{ "model": "provider/model" }` or `{ "providerID": ..., "modelID": ... }`.

## Publishing

Only if asked. Bump `version` first.

```bash
npm publish --access public
```

## Install (local)

One command, no clone:

```bash
bunx github:levyvix/opencode-advisor --all          # or #v2.0.0 to pin
```

Or from a clone:

```bash
bun run setup          # copies advisor to ~/.config/opencode/plugins/advisor/index.ts
bun run setup --all
bun run setup --status
bun run setup --remove advisor
```

V2 discovers local plugin **directories** containing `index.ts` (or `server.ts`); a single `.ts` file at the root of `plugins/` is not a V2 plugin. Config entries must also name directories:

```jsonc
{ "plugins": ["./opencode-advisor/src/advisor"] }
```

`plugin.use` policies match the **package name or absolute path**, not the plugin ID. The installed path is `/home/<user>/.config/opencode/plugins/advisor`; under `deny *` that exact directory needs an `allow`. Since 2.5.0 the check verifies what npm installs for package/Git sources, and Git/URL specs require an exact allow (wildcards do not cover them).

## Requirements

- OpenCode >= 2.0 for the advisor plugin (`@opencode/plugin` dependency)
- An authenticated provider for the advisor model (`/connect`)
- `bun` for the setup script and typecheck (`bun run typecheck`)
