import { buildPrompt } from "../src/advisor"

let failed = 0
function assert(name: string, ok: boolean, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`)
  if (!ok) failed++
}

const prompt = buildPrompt(120, "User: hello\n\nAssistant: hi")

assert("addresses the advisor in the user message", prompt.includes("(Advisor: please keep your guidance under 120 words"))
assert("keeps the transcript", prompt.includes("User: hello") && prompt.includes("Assistant: hi"))
assert("has the transcript separator", prompt.includes("--- CONVERSATION TRANSCRIPT ---"))
assert("states the advisor has no tools", prompt.includes("You have no tools"))
assert("forbids assuming a stack", prompt.includes("Never assume a language or framework"))

const other = buildPrompt(60, "x")
assert("honours a different word budget", other.includes("under 60 words"))

console.log(failed === 0 ? "all prompt cases passed" : `${failed} case(s) failed`)
if (failed > 0) process.exit(1)
