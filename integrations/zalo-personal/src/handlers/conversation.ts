import type { ConversationHandlers } from "@chatbotx.io/sdk"
import { DestType, ThreadType } from "zca-js"
import { logger } from "../lib/logger"
import { parseZaloThreadTarget } from "../lib/thread-target"
import { withZaloApi } from "../lib/with-api"
import type { ZaloPersonalAuthValue } from "../schema"

/**
 * Shows "typing…" to the contact or group. Zalo clears it by itself after a few
 * seconds, so `typing: false` has nothing to call. A failure is only logged:
 * a missing typing dot must never stop the reply that follows it.
 */
const sendTyping: ConversationHandlers<ZaloPersonalAuthValue>["sendTyping"] =
  async ({ ctx, data: { contact, typing } }) => {
    if (!(typing && contact.sourceId)) {
      return
    }
    const { threadId, threadType } = parseZaloThreadTarget(contact.sourceId)
    try {
      await withZaloApi(ctx, (api) =>
        threadType === ThreadType.Group
          ? api.sendTypingEvent(threadId, ThreadType.Group)
          : api.sendTypingEvent(threadId, ThreadType.User, DestType.User),
      )
    } catch (error) {
      logger.warn({ err: error }, "Zalo personal typing indicator failed")
    }
  }

export const conversationHandlers: Partial<
  ConversationHandlers<ZaloPersonalAuthValue>
> = { sendTyping }
