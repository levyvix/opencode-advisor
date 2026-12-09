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

Respond in under 300 words. Use enumerated steps. Do NOT write code — only advise.`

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

You have an \`advisor\` tool that reads this conversation and returns a short plan or course correction from a stronger reviewer model. It takes no arguments.

Use it on your own initiative, without being asked:
- BEFORE substantive work — writing code, editing files, committing to an interpretation, or building on an assumption. Orientation first (reading files, searching, fetching docs), then call \`advisor\`.
- When stuck: errors keep recurring, the approach is not converging, or results do not fit expectations.
- Before you declare a task complete, after the deliverable is durable (file written, command run, change committed).
- When you are about to change approach.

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

/** Keeps only the parts of a session message that are useful as a plain transcript. */
function renderMessage(message: any): { role: string; text: string } | null {
  if (!message || typeof message !== "object") return null
  if (message.type === "user") {
    return { role: "User", text: String(message.text ?? "") }
  }
  if (message.type === "assistant") {
    const text = Array.isArray(message.content)
      ? message.content
          .filter((part: any) => part?.type === "text")
          .map((part: any) => String(part.text ?? ""))
          .join("")
      : ""
    return { role: "Assistant", text }
  }
  return null
}

function buildTranscript(messages: readonly any[], excludeID?: string) {
  return messages
    .filter((message) => !excludeID || message?.id !== excludeID)
    .map(renderMessage)
    .filter((entry): entry is { role: string; text: string } => Boolean(entry && entry.text.trim()))
    .map((entry) => `${entry.role}: ${entry.text}`)
    .join("\n\n")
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

export default Plugin.define({
  id: "advisor",
  async setup(ctx) {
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

          const prompt = `${SYSTEM_PROMPT}\n\n--- CONVERSATION TRANSCRIPT ---\n\n${transcript}`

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
