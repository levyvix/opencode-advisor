import { buildTranscript } from "../src/advisor"

function assert(name: string, ok: boolean, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`)
  if (!ok) failed++
}

let failed = 0

const readPart = {
  type: "tool",
  name: "read",
  state: {
    status: "completed",
    input: { path: "/tmp/demo/src/server.js" },
    content: [{ type: "text", text: 'import http from "node:http"\nexport function createServer() {}' }],
  },
}

const searchPart = {
  type: "tool",
  name: "execute",
  state: { status: "completed", input: { code: 'return await search({ query: "advisor" })' }, content: [] },
}

const bigPart = {
  type: "tool",
  name: "read",
  state: { status: "completed", input: { path: "/tmp/big.log" }, content: [{ type: "text", text: "x".repeat(5000) }] },
}

const transcript = buildTranscript(
  [
    { id: "m1", type: "user", text: "Refactor the 404 handler" },
    {
      id: "m2",
      type: "assistant",
      content: [{ type: "text", text: "Reading the server first." }, readPart],
    },
    { id: "current", type: "assistant", content: [{ type: "text", text: "SHOULD NOT APPEAR" }] },
  ],
  "current",
)

assert("includes user request", transcript.includes("Refactor the 404 handler"))
assert("includes assistant prose", transcript.includes("Reading the server first."))
assert("includes tool call name and input", transcript.includes("[tool] read(path=/tmp/demo/src/server.js"))
assert("includes file content the executor read", transcript.includes('import http from "node:http"'))
assert("excludes the current message", !transcript.includes("SHOULD NOT APPEAR"))

const big = buildTranscript([{ id: "m", type: "assistant", content: [bigPart] }])
assert("truncates a single tool output", big.includes("chars truncated") && big.length < 2500, `${big.length} chars`)

const huge = buildTranscript(
  Array.from({ length: 60 }, (_, i) => ({
    id: `m${i}`,
    type: "assistant",
    content: [{ type: "text", text: `step ${i} `.repeat(100) }],
  })),
)
assert("truncates the whole transcript", huge.includes("characters truncated") && huge.length < 32_000, `${huge.length} chars`)

const codeMode = buildTranscript([{ id: "m", type: "assistant", content: [searchPart] }])
assert("renders code-mode call without results", codeMode.includes('[tool] execute(code=return await search'))

console.log(failed === 0 ? "all transcript cases passed" : `${failed} case(s) failed`)
if (failed > 0) process.exit(1)
