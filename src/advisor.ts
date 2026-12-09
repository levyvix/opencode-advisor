import { Plugin } from "@opencode/plugin"

const STORAGE_KEY = "model"
const DEFAULT_PROVIDER = "deepseek"
const DEFAULT_MODEL = "deepseek-v4-pro"

type ModelRef = { providerID: string; id: string }

const SYSTEM_PROMPT = `You are a strategic advisor for a coding agent. Read the conversation transcript below and provide a concise plan or course correction.

Your advice must be actionable — tell the executor:
- What to do next
- What order to proceed in
- What to watch out for
- What not to do

Key heuristics:
- Prefer the simplest approach that meets the spec
- Flag approaches that create maintenance burden
- If the executor is stuck or looping, suggest a different approach
- If tests or evidence contradict an assumption, say so explicitly

What you can and cannot see:
- You have no tools. You cannot read files, run commands, or browse the web. The transcript is all you have.
- Use the concrete evidence in it: file paths, code, command output, language, framework, versions.
- If the transcript does not establish something you need, say exactly what the executor should inspect next. Never assume a language or framework that the transcript does not show.

Use enumerated steps. Do NOT write code — only advise.`

const TOOL_DESCRIPTION = `Consult a strategic advisor (backed by a stronger reviewer model, configurable; defaults to DeepSeek V4 Pro) that reads your full conversation context and provides a concise plan or course correction.

Call advisor BEFORE substantive work — before writing code, editing files, committing to an interpretation, or building on an assumption. If the task requires orientation first (finding files, reading code, fetching docs), do that, then call advisor. Orientation is NOT substantive work.

Also call advisor:
- When stuck — errors recurring, approach not converging, results that don't fit
- When considering a change of approach
- When you believe the task is complete. BEFORE this call, make your deliverable durable: write the file, save the result, commit the change

On tasks longer than a few steps, call advisor at least once before committing to an approach and once before declaring done. On short reactive turns where tool output directly dictates the next action, skip advisor.

Give the advice serious weight. Only override if you have primary-source evidence that contradicts a specific claim. Surface conflicts in another advisor call rather than silently switching approaches.`

/**
 * Injected into every model request as system context. The tool description alone is
 * not enough: executors routinely skip the advisor unless the rule is in their system
 * prompt, so the policy lives here as well.
 */
const POLICY = `## Advisor policy (active in this session)

You have an \`advisor\` tool backed by a stronger reviewer model. It takes NO parameters — when you call it, this entire conversation is forwarded: the task, every tool call you made, and every result you saw.

Call advisor BEFORE substantive work — before writing, before committing to an interpretation, before building on an assumption. If the task requires orientation first (finding files, fetching a source, seeing what is there), do that, then call advisor. Orientation is not substantive work. Writing, editing, and declaring an answer are.
Also call advisor:
- When you believe the task is complete. BEFORE this call, make your deliverable durable: write the file, save the result, commit the change. The advisor call takes time; if the session ends during it, a durable result persists and an unwritten one does not.
- When stuck — errors recurring, approach not converging, results that do not fit.
- When considering a change of approach.

On tasks longer than a few steps, call advisor at least once before committing to an approach and once before declaring done. On short reactive tasks where the next action is dictated by tool output you just read, you do not need to call — the advisor adds most of its value on the first call, before the approach crystallizes.

Give the advice serious weight. If you follow a step and it fails empirically, or you have primary-source evidence that contradicts a specific claim (the file says X), adapt. A passing self-test is not evidence the advice is wrong — it is evidence your test does not check what the advice is checking.
If you retrieved data pointing one way and the advisor points another, do not silently switch: surface the conflict in one more advisor call — "I found X, you suggest Y, which constraint breaks the tie?"

The advisor has no tools. It cannot read files or browse the web: it sees this conversation, including the output of the tools you ran. Context it does not have is context you did not gather. Read the relevant files and check the facts first, and say in your own message what you found (project shape, files, constraints), so the advice is about this codebase instead of a generic guess.

Who to ask:
- \`question\` (the user) only when they own the answer: product intent, missing or false premises, credentials, irreversible or destructive choices, personal or project preference. Never ask the user something the repository can answer.
- \`advisor\` for technical judgment the transcript can settle: design, ordering, risk, debugging direction, conflicting evidence. Never use the advisor for something only the user can decide.
- Neither, when the next action is dictated by tool output you just read or by an obvious call.

Skip it only for short reactive turns where tool output directly dictates the next action.

This is not optional paperwork: a skipped advisor call on substantive work is a mistake. Give its advice serious weight.`

function formatRef(model: ModelRef) {
  return `${model.providerID}/${model.id}`
}

function envModel(): ModelRef | null {
  const env = (typeof process !== "undefined" && process.env) || {}
  const combined = env.OPENCODE_ADVISOR_MODEL
  if (combined && combined.includes("/")) {
    const index = combined.indexOf("/")
    const providerID = combined.slice(0, index)
    const id = combined.slice(index + 1)
    if (providerID && id) return { providerID, id }
  }
  const providerID = env.OPENCODE_ADVISOR_PROVIDER
  const id = env.OPENCODE_ADVISOR_MODEL
  if (providerID && id) return { providerID, id }
  return null
}

function optionsModel(options: Record<string, any> | undefined): ModelRef | null {
  if (!options || typeof options !== "object") return null
  if (typeof options.model === "string" && options.model.includes("/")) {
    const index = options.model.indexOf("/")
    const providerID = options.model.slice(0, index)
    const id = options.model.slice(index + 1)
    if (providerID && id) return { providerID, id }
  }
  const providerID = options.providerID
  const id = options.modelID ?? options.id
  if (typeof providerID === "string" && typeof id === "string") return { providerID, id }
  return null
}

const TOOL_OUTPUT_LIMIT = 2_000
const TRANSCRIPT_LIMIT = 30_000
const HEAD_LIMIT = 8_000

function truncate(text: string, limit: number) {
  if (text.length <= limit) return text
  return `${text.slice(0, limit)}\n… (${text.length - limit} chars truncated)`
}

function summarizeInput(input: any) {
  if (!input || typeof input !== "object") return ""
  return Object.entries(input)
    .slice(0, 4)
    .map(([key, value]) => {
      if (typeof value === "string") return `${key}=${truncate(value, 160)}`
      try {
        return `${key}=${truncate(JSON.stringify(value), 120)}`
      } catch {
        return `${key}=?`
      }
    })
    .join(", ")
}

function toolResultText(content: any) {
  if (!Array.isArray(content)) return ""
  return content
    .map((part) => {
      if (part?.type === "text") return String(part.text ?? "")
      if (part?.type === "file") return `[file ${part.uri ?? ""}]`
      return ""
    })
    .filter(Boolean)
    .join("\n")
}

/**
 * The advisor has no tools, so what the executor read is only visible to it through
 * this transcript. Tool calls and their (truncated) results are included for that
 * reason — without them the advisor guesses at the stack instead of using the code.
 */
function renderToolPart(part: any) {
  const name = typeof part?.name === "string" ? part.name : "tool"
  const state = part?.state ?? {}
  const input = summarizeInput(state.input)
  const head = input ? `${name}(${input})` : name
  const result = toolResultText(state.content)
  return result ? `[tool] ${head}\n${truncate(result, TOOL_OUTPUT_LIMIT)}` : `[tool] ${head}`
}

/** Keeps only the parts of a session message that are useful as a plain transcript. */
export function renderMessage(message: any): { role: string; text: string } | null {
  if (!message || typeof message !== "object") return null
  if (message.type === "user") {
    return { role: "User", text: String(message.text ?? "") }
  }
  if (message.type === "assistant") {
    const blocks: string[] = []
    for (const part of message.content ?? []) {
      if (part?.type === "text" && part.text) {
        blocks.push(String(part.text))
      } else if (part?.type === "tool") {
        blocks.push(renderToolPart(part))
      }
    }
    return { role: "Assistant", text: blocks.filter(Boolean).join("\n\n") }
  }
  return null
}

export function buildTranscript(messages: readonly any[], excludeID?: string) {
  const joined = messages
    .filter((message) => !excludeID || message?.id !== excludeID)
    .map(renderMessage)
    .filter((entry): entry is { role: string; text: string } => Boolean(entry && entry.text.trim()))
    .map((entry) => `${entry.role}: ${entry.text}`)
    .join("\n\n")

  if (joined.length <= TRANSCRIPT_LIMIT) return joined

  const head = joined.slice(0, HEAD_LIMIT)
  const tail = joined.slice(joined.length - (TRANSCRIPT_LIMIT - HEAD_LIMIT))
  return `${head}\n\n… (${joined.length - TRANSCRIPT_LIMIT} characters truncated) …\n\n${tail}`
}

function errorMessage(error: unknown) {
  if (error instanceof Error) return error.message
  if (typeof error === "string") return error
  try {
    return JSON.stringify(error)
  } catch {
    return String(error)
  }
}

export function buildPrompt(words: number, transcript: string) {
  return [
    SYSTEM_PROMPT,
    "",
    `(Advisor: please keep your guidance under ${words} words. I need a focused starting point, not a comprehensive plan.)`,
    "",
    "--- CONVERSATION TRANSCRIPT ---",
    "",
    transcript,
  ].join("\n")
}

export default Plugin.define({
  id: "advisor",
  async setup(ctx) {
    const calls = new Map<string, number>()

    if (ctx.options?.policy !== false) {
      await ctx.session.hook("context", (event) => {
        event.system.push({ type: "text", text: POLICY })
      })
    }

    async function currentModel(): Promise<ModelRef> {
      const fromEnv = envModel()
      if (fromEnv) return fromEnv

      const stored = (await ctx.storage.get(STORAGE_KEY)) as ModelRef | undefined
      if (stored && typeof stored.providerID === "string" && typeof stored.id === "string") {
        return stored
      }

      return optionsModel(ctx.options as Record<string, any>) ?? { providerID: DEFAULT_PROVIDER, id: DEFAULT_MODEL }
    }

    /** Resolves `provider/model`, an exact model id/name, or an unambiguous partial id. */
    async function resolveInput(input: string): Promise<{ model: ModelRef } | { error: string }> {
      const listed = await ctx.model.list()
      const available = (listed?.data ?? listed ?? []) as readonly any[]
      const enabled = available.filter((model) => model.enabled !== false)
      const models = enabled.length > 0 ? enabled : available

      if (input.includes("/")) {
        const index = input.indexOf("/")
        const providerID = input.slice(0, index)
        const id = input.slice(index + 1)
        const hit = models.find(
          (model) => model.providerID === providerID && (model.id === id || model.name === id),
        )
        if (!hit) {
          return { error: `No available model \`${input}\`. Run \`/advisor\` with no argument to see the current one.` }
        }
        return { model: { providerID: hit.providerID, id: hit.id } }
      }

      const wanted = input.toLowerCase()
      const exact = models.filter(
        (model) => String(model.id).toLowerCase() === wanted || String(model.name).toLowerCase() === wanted,
      )
      if (exact.length === 1) return { model: { providerID: exact[0].providerID, id: exact[0].id } }
      if (exact.length > 1) {
        return { error: `Multiple models match \`${input}\`: ${exact.map(formatRef).join(", ")}. Use provider/model.` }
      }

      const partial = models.filter(
        (model) =>
          String(model.id).toLowerCase().includes(wanted) || String(model.name).toLowerCase().includes(wanted),
      )
      if (partial.length === 1) return { model: { providerID: partial[0].providerID, id: partial[0].id } }
      if (partial.length > 1) {
        const shown = partial.slice(0, 10).map(formatRef).join(", ")
        return { error: `\`${input}\` is ambiguous: ${shown}${partial.length > 10 ? ", …" : ""}. Use provider/model.` }
      }

      return { error: `No available model matches \`${input}\`. Use provider/model.` }
    }

    await ctx.tool.transform((editor) => {
      editor.add({
        name: "advisor",
        description: TOOL_DESCRIPTION,
        input: { type: "object", properties: {}, additionalProperties: false },
        options: { codemode: true },
        async execute(_input, context) {
          const limit = typeof ctx.options?.maxUses === "number" ? ctx.options.maxUses : 8
          const used = calls.get(context.sessionID) ?? 0
          if (limit > 0 && used >= limit) {
            return {
              content: `Advisor call limit reached (${limit} per session). Continue with the evidence you already have, or raise the maxUses option.`,
            }
          }
          calls.set(context.sessionID, used + 1)

          const words = typeof ctx.options?.words === "number" ? Math.max(40, ctx.options.words) : 180
          const model = await currentModel()

          let transcript: string
          try {
            const messages = await ctx.session.context({ sessionID: context.sessionID })
            transcript = buildTranscript(messages, context.messageID)
          } catch (error) {
            return { content: `Advisor could not read the session: ${errorMessage(error)}` }
          }

          if (!transcript.trim()) {
            return { content: "Advisor declined: no prior conversation to analyze." }
          }

          const prompt = buildPrompt(words, transcript)

          try {
            const scope = ctx.experimental?.generate ?? ctx.generate
            const generate = scope.text
            const result = await generate.call(scope, { model, prompt })
            return { content: String(result?.text ?? "").trim() || "Advisor returned no advice." }
          } catch (error) {
            return { content: `Advisor failed (${formatRef(model)}): ${errorMessage(error)}` }
          }
        },
      })
    })

    await ctx.command.transform((editor) => {
      editor.add({
        name: "advisor",
        description: "Show or set the model the advisor tool consults: /advisor [provider/model|reset]",
        async execute({ sessionID, prompt }) {
          const raw = String(prompt?.text ?? "")
          const arg = raw.replace(/^\s*\/advisor\b/i, "").trim()

          if (!arg) {
            const model = await currentModel()
            await ctx.session.synthetic({
              sessionID,
              text: [
                `**Advisor model:** \`${formatRef(model)}\``,
                "",
                "Change it with `/advisor <provider/model>` (a bare model name works when it is unambiguous).",
                "Reset to the plugin default with `/advisor reset`.",
              ].join("\n"),
            })
            return
          }

          if (arg === "reset" || arg === "default") {
            await ctx.storage.remove(STORAGE_KEY)
            const model = await currentModel()
            await ctx.session.synthetic({
              sessionID,
              text: `Advisor model reset. Now using \`${formatRef(model)}\`.`,
            })
            return
          }

          const resolved = await resolveInput(arg)
          if ("error" in resolved) {
            await ctx.session.synthetic({ sessionID, text: `Advisor: ${resolved.error}` })
            return
          }

          await ctx.storage.set(STORAGE_KEY, resolved.model)
          await ctx.session.synthetic({
            sessionID,
            text: `Advisor will now consult \`${formatRef(resolved.model)}\`.`,
          })
        },
      })
    })
  },
})
