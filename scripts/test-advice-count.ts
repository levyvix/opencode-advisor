import { adviceCount, adviceLabel } from "../src/advice-count"

function assistant(...content: any[]) {
  return { type: "assistant", content }
}

const direct = { type: "tool", name: "advisor", state: { status: "completed", input: {} } }
const codeMode = {
  type: "tool",
  name: "execute",
  state: { status: "completed", input: { code: "const advice = await tools.advisor();\nreturn advice;" } },
}
const searchOnly = {
  type: "tool",
  name: "execute",
  state: { status: "completed", input: { code: 'const r = await search({ query: "advisor" });\nreturn r;' } },
}
const shell = { type: "tool", name: "shell", state: { status: "completed", input: { command: "ls" } } }
const user = { type: "user", text: "hi" }

const cases: { name: string; messages: any[]; expected: number }[] = [
  { name: "empty session", messages: [], expected: 0 },
  { name: "one direct call", messages: [user, assistant(direct)], expected: 1 },
  { name: "one code-mode call", messages: [user, assistant(codeMode)], expected: 1 },
  { name: "two calls in one step", messages: [assistant(codeMode, direct)], expected: 2 },
  { name: "search for the word advisor is not a call", messages: [assistant(searchOnly)], expected: 0 },
  { name: "unrelated tools", messages: [assistant(shell)], expected: 0 },
  { name: "user text mentioning advisor", messages: [{ type: "user", text: "call tools.advisor()" }], expected: 0 },
]

let failed = 0
for (const test of cases) {
  const got = adviceCount(test.messages)
  const ok = got === test.expected
  if (!ok) failed++
  console.log(`${ok ? "PASS" : "FAIL"} ${test.name}: expected ${test.expected}, got ${got}`)
}

const labels = [0, 1, 2, 7].map((n) => `${n} -> "${adviceLabel(n)}"`).join(", ")
console.log(`labels: ${labels}`)

if (failed > 0) {
  console.error(`${failed} case(s) failed`)
  process.exit(1)
}
console.log("all advice-count cases passed")
