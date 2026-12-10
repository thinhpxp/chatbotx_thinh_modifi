import type { ConversationHandlers } from "@chatbotx.io/sdk"
import { logger } from "../lib/logger"
import { resolveTelegramPeer } from "../lib/peer-cache"
import { parseTelegramThreadTarget } from "../lib/thread-target"
import { withTelegramApi } from "../lib/with-api"
import type { TelegramPersonalAuthValue } from "../schema"

/**
 * Sends a `typing` action to the chat. A failure is only logged so a missing
 * typing indicator never blocks the reply that follows it.
 */
const sendTyping: ConversationHandlers<TelegramPersonalAuthValue>["sendTyping"] =
  async ({ ctx, data: { contact, typing } }) => {
    if (!(typing && contact.sourceId)) {
      return
    }
    const { threadId } = parseTelegramThreadTarget(contact.sourceId)
    try {
      await withTelegramApi(ctx, async (client) => {
        const peer = await resolveTelegramPeer(client, threadId)
        await client.setTyping({ peerId: peer, status: "typing" })
      })
    } catch (error) {
      logger.warn({ err: error }, "Telegram personal typing indicator failed")
    }
  }

export const conversationHandlers: Partial<
  ConversationHandlers<TelegramPersonalAuthValue>
> = { sendTyping }
