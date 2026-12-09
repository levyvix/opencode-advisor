import { Plugin } from "@opencode/plugin/tui"
import { adviceCount, adviceLabel } from "./advice-count"

export default Plugin.define({
  id: "advisor.badge",
  setup(context) {
    return context.ui.slot({
      append: "prompt.footer.status",
      render: ({ sessionID }) => {
        if (!sessionID) return null
        const label = adviceLabel(adviceCount(context.data.session.message.list(sessionID)))
        if (!label) return null
        return <text fg={context.theme.text.base}>{label}</text>
      },
    })
  },
})
