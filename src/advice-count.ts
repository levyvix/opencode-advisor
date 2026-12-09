/**
 * Code Mode runs the advisor inside the `execute` tool, so the call appears as
 * execute code rather than as its own tool part. Direct agents produce a part
 * named `advisor`. Both are counted.
 */
const ADVISOR_CALL = /\btools\.advisor\s*\(/

export function adviceCount(messages: readonly any[] | undefined) {
  let count = 0
  for (const message of messages ?? []) {
    if (message?.type !== "assistant") continue
    for (const part of message.content ?? []) {
      if (part?.type !== "tool") continue
      if (part.name === "advisor") {
        count++
        continue
      }
      const code = part.state?.input?.code
      if (part.name === "execute" && typeof code === "string" && ADVISOR_CALL.test(code)) count++
    }
  }
  return count
}

export function adviceLabel(count: number) {
  if (count <= 0) return ""
  return count === 1 ? "1 advice" : `${count} advices`
}
