# OpenCode Advisor Plugin

First-class `advisor()` tool for OpenCode. The executor model (any provider) can consult a stronger reviewer model for strategic guidance mid-task — before writing code, when stuck, or before declaring done.

This fork ports the **advisor** plugin to the OpenCode V2 plugin API (`@opencode/plugin`). The upstream repository targets the V1 API, whose plugins do not load in OpenCode 2.x.

The **`/btw` plugin is unchanged from upstream** and still targets V1. It is left as-is for OpenCode 1.x users; it does not load on OpenCode 2.x.

## How it works

The `advisor` tool appears in the executor's tool list alongside `bash`, `read`, `edit`, etc. The executor decides **autonomously** when to call it based on the tool description's timing guidance — exactly like Claude Code's native advisor tool.

The tool description alone is not enough: models routinely skip a tool they are never told to use, even when the task is substantive. The plugin therefore also injects an advisor policy into **every model request** through the `context` hook, so the timing rule is part of the system prompt rather than only the tool catalog. Measured with blind tasks (no mention of "advisor" in the user prompt):

| Executor | Substantive task | Trivial question |
| --- | --- | --- |
| `opencode-go/deepseek-v4.1-flash` | calls advisor | skips advisor |
| `openai/gpt-6.1-sol` | calls advisor | — |

Disable the injection with the `policy` option if you only want the tool description:

```jsonc
{ "plugins": [{ "package": "./opencode-advisor/src/advisor", "options": { "policy": false } }] }
```

Options: `policy` (default `true`), `words` (default `180`), `maxUses` (default `8`, `0` = unlimited), plus `model` / `providerID` + `modelID`.

## Footer badge

The TUI part adds a counter to the prompt footer for the current session:

```
1 advice        (after one advisor call)
2 advices       (after two)
```

It counts both call shapes: a part named `advisor` (direct tool call) and an `execute` part whose code calls `tools.advisor()` (Code Mode). Merely searching for or mentioning the word "advisor" does not count. The counter is session-scoped and disappears when there are no calls.

## Notes taken from Anthropic's advisor tool

The design follows the published [`advisor_20260301` tool](https://platform.claude.com/docs/en/agents-and-tools/tool-use/advisor-tool) where it transfers to a plugin:

**Adopted**

- **Two timings:** an early call after a few exploratory reads (not before orientation), and a final call after writes and test output are in the transcript.
- **The advisor sees everything the executor did:** the policy says so explicitly, and tool calls/results are in the transcript.
- **"A passing self-test is not evidence the advice is wrong."** Written into the policy verbatim in spirit: adapt only on primary-source evidence, and reconcile conflicts in one more call.
- **Word cap addressed to the advisor.** A line in the user message (`Advisor: keep your guidance under N words`) is followed more reliably than a third-person instruction in a system prompt. `words` option, default 180.
- **Per-session call cap.** `maxUses` option, default 8 (`0` disables). Long tasks need two or three calls; a cap stops runaway spend.
- **Pairing advice:** the gain shrinks as the executor approaches the advisor's capability, so a cheap executor plus a stronger advisor is the intended shape.

**Measured, then not adopted**

- **Mid-conversation nudge for under-calling executors** (an extra user message before the second turn). Anthropic measured +7pp pass rate on Haiku, no effect on Sonnet, and a slight *loss* on Opus. The injected policy already gets calls from `deepseek-v4.1-flash`, `claude-haiku-5-5` and `gpt-6.1-sol` on substantive tasks, so the extra message would only add noise.
- **Hard checkpoint** ("first write/edit must be preceded by an advisor call, including one-line edits"). Anthropic reports it raises pass rates on under-calling tasks but over-calls on tasks where the first action needs no planning, and it cost ~4pp on browse-heavy workloads. Our blind tests show a mechanical rename correctly skipping the advisor, which is the behavior we want to keep.

```
Executor: "I need to plan this implementation → calls advisor()"
         ↓
Plugin reads the session transcript through the V2 session API
         ↓
Stateless generation with the advisor model (no temp session, no tools)
         ↓
Returns <300 word guidance → injected as tool result
         ↓
Executor continues with advice integrated
```

The advisor has **no tools**. It cannot read files or browse the web, so it only knows what the transcript contains. The plugin includes tool calls and their outputs (truncated) in that transcript, and the injected policy tells the executor to gather the context first and say what it found. Context the executor did not gather is context the advisor does not have — and it will ask for what is missing instead of assuming a stack.

## Requirements

- OpenCode >= 2.0
- An authenticated provider for the advisor model (`/connect`)

## Install

### One command (no clone)

```bash
bunx github:levyvix/opencode-advisor --all
```

That resolves the repo, runs the setup script, and writes
`~/.config/opencode/plugins/advisor/index.ts`. Pin a release with
`bunx github:levyvix/opencode-advisor#v2.0.0 --all`.

`npx github:levyvix/opencode-advisor --all` works too on a healthy Node install.
Once published, `bunx @u007/opencode-advisor --all` is equivalent.

Useful flags: `--status`, `--all`, `--remove advisor`, `--help`.

### Local plugin directory

OpenCode V2 loads every directory under `~/.config/opencode/plugins/` that contains an `index.ts` (`server.ts` also works):

```bash
git clone https://github.com/levyvix/opencode-advisor
cd opencode-advisor
bun run setup          # copies the advisor plugin into ~/.config/opencode/plugins/advisor/index.ts
bun run setup --all    # non-interactive
bun run setup --status # show what is installed
```

Or point the config at the repo's source directory:

```jsonc
{
  "plugins": ["./opencode-advisor/src/advisor"]
}
```

Configured local paths must name directories, not files.

### As a package

```jsonc
{
  "plugins": ["@u007/opencode-advisor"]
}
```

A package entry loads every part, so on OpenCode 2.x use the local-directory form above if you want to avoid loading the V1 `btw` part.

### Policies (`plugin.use`)

`plugin.use` denies a plugin by **unversioned package name or absolute path** — not by the plugin ID (`advisor`). OpenCode 2.5.0 tightened this check to verify what npm actually installs.

- **Local install (default here):** the resource is the plugin directory, e.g. `/home/you/.config/opencode/plugins/advisor`. Under a broad `deny *`, allow that exact absolute path.
- **npm / Git install:** the resource is the package or source spec. Git and URL sources need an allow rule for the exact spec (`github:levyvix/opencode-advisor`, `git+https://…`); wildcards such as `acme-*` do not match them. npm aliases are checked as the real package (`x@npm:pkg` → `pkg`), and a spec npm cannot parse is blocked whenever any `plugin.use` deny exists.

```jsonc
{
  "policies": [
    { "action": "plugin.use", "resource": "*", "effect": "deny" },
    {
      "action": "plugin.use",
      "resource": "/home/you/.config/opencode/plugins/advisor",
      "effect": "allow"
    }
  ]
}
```

If you install through `plugins` instead, allow the spec you wrote:

```jsonc
{ "action": "plugin.use", "resource": "github:levyvix/opencode-advisor", "effect": "allow" }
```

With no `plugin.use` statements, nothing changes: unconfigured actions are allowed.

## Configuring the advisor model

Defaults to `deepseek/deepseek-v4-pro`. Precedence, highest first:

1. **`/advisor <model>` command** — persisted per plugin, survives restarts.
   ```
   /advisor                      # show the active model
   /advisor openrouter/anthropic/claude-opus-4-7
   /advisor claude-opus-4-7      # bare name, resolved when unambiguous
   /advisor reset                # back to the config/env/default value
   ```
2. **Environment variables** — `OPENCODE_ADVISOR_MODEL="provider/model"`, or `OPENCODE_ADVISOR_PROVIDER` + `OPENCODE_ADVISOR_MODEL`.
3. **Plugin options** in `opencode.json(c)`.
4. **Built-in default** — `deepseek/deepseek-v4-pro`.

```jsonc
{
  "plugins": [
    {
      "package": "./opencode-advisor/src/advisor",
      "options": { "model": "anthropic/claude-opus-4-7" }
    }
  ]
}
```

Split form is also accepted: `{ "providerID": "anthropic", "modelID": "claude-opus-4-7" }`.

The chosen provider must be authenticated in OpenCode (`/connect`). `/advisor` validates the model against the ones currently available before saving it.

## How the executor knows when to call it

The tool description tells the model:

- Call **before substantive work** — after reading/discovery, before writing code
- Call **when stuck** — errors recurring, approach not converging
- Call **before declaring done** — after deliverable is durable
- On long tasks: at least once before approach + once before done
- Give advice serious weight; surface conflicts rather than silently switching

## BTW Command (unchanged — V1 only)

The `/btw` plugin in this fork is identical to upstream. It uses the V1 plugin API (`command.execute.before` + `@opencode-ai/sdk`), so it does **not** load on OpenCode 2.x. It is included for OpenCode 1.x users only; install it with the upstream instructions if you are on V1.

## Migrating from V1

- `plugin` → `plugins` in config; tuple entries → `{ "package": ..., "options": {...} }`.
- The advisor plugin default-exports `Plugin.define({ id, setup })` instead of returning a hooks object.
- The advisor call no longer creates and deletes an ephemeral session — it uses stateless generation.
- The advisor model moved from the `config` hook to `ctx.storage` (`/advisor`), env vars, and `ctx.options`.
- The `/btw` plugin was not ported and keeps its V1 entrypoint.

## License

MIT
