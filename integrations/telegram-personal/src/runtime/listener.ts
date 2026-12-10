import type { Dialog, Message, User } from "@mtcute/core"
import { fetchTelegramGroupDetails } from "../handlers/contact"
import { loginWithTelegramSession } from "../lib/client"
import { downloadTelegramFileWithTimeout } from "../lib/download-media"
import {
  extractFloodWaitSeconds,
  isTelegramPersonalSessionError,
} from "../lib/error-mapper"
import { logger } from "../lib/logger"
import { warmTelegramPeerCache } from "../lib/peer-cache"
import {
  toTelegramGroupInfo,
  toTelegramSyncedContact,
} from "../lib/peer-mappers"
import type {
  TelegramPersonalAuthValue,
  TelegramPersonalGroupEventPayload,
  TelegramPersonalGroupInfo,
  TelegramPersonalGroupMemberInfo,
  TelegramPersonalMessagePayload,
  TelegramPersonalSyncedContact,
} from "../schema"
import {
  toTelegramGroupEventFromMemberUpdate,
  toTelegramGroupEventFromMessage,
  toTelegramPersonalPayload,
} from "./payload"

export type TelegramListenerEndReason = "revoked" | "flood_wait" | "closed"

export type TelegramListenerHandlers = {
  onMessage: (payload: TelegramPersonalMessagePayload) => void
  onEditMessage?: (payload: TelegramPersonalMessagePayload) => void
  onGroupEvent?: (payload: TelegramPersonalGroupEventPayload) => void
  onConnected?: () => void
  onEnd: (
    reason: TelegramListenerEndReason,
    detail?: { retryAfterSeconds?: number; message?: string },
  ) => void
}

export type TelegramSyncHandle = {
  getContacts: () => Promise<TelegramPersonalSyncedContact[]>
  listGroups: () => Promise<TelegramPersonalGroupInfo[]>
  getGroupDetails: (input: {
    groupId: string
    memberLimit?: number
  }) => Promise<{
    group: TelegramPersonalGroupInfo | null
    members: TelegramPersonalGroupMemberInfo[]
  }>
  iterOneToOneDialogs: (limit?: number) => AsyncIterable<{
    chat: User
    topMessageId: number
  }>
  iterChatHistory: (
    chatId: number,
    options?: { limit?: number },
  ) => AsyncIterable<TelegramPersonalMessagePayload>
  downloadFileBuffer: (fileId: string) => Promise<Buffer>
  downloadUserAvatar: (userId: string) => Promise<Buffer | null>
}

export type TelegramListenerHandle = {
  telegramUserId: string
  username: string | null
  stop: () => void
  sync: TelegramSyncHandle
}

const sleepWithStop = async (
  ms: number,
  isStopped: () => boolean,
): Promise<void> => {
  const deadline = Date.now() + ms
  while (!isStopped() && Date.now() < deadline) {
    const slice = Math.min(1000, deadline - Date.now())
    if (slice <= 0) {
      break
    }
    await new Promise((resolve) => setTimeout(resolve, slice))
  }
}

const REPLY_LOOKUP_TIMEOUT_MS = 3000

const resolveReplyMessage = async (
  client: Awaited<ReturnType<typeof loginWithTelegramSession>>,
  message: Message,
): Promise<Message | null> => {
  const reply = message.replyToMessage
  if (!reply?.id) {
    return null
  }
  if (reply.quoteText?.trim() && reply.sender) {
    return null
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      client.getReplyTo(message).catch(() => null),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), REPLY_LOOKUP_TIMEOUT_MS)
      }),
    ])
  } finally {
    if (timer) {
      clearTimeout(timer)
    }
  }
}

export const startTelegramListener = async (
  auth: TelegramPersonalAuthValue,
  handlers: TelegramListenerHandlers,
): Promise<TelegramListenerHandle> => {
  const client = await loginWithTelegramSession(auth, { disableUpdates: false })
  const self = await client.getMe()
  const own = {
    userId: String(self.id),
    username: self.username ?? null,
  }

  let stopped = false
  let ended = false

  const end = (
    reason: TelegramListenerEndReason,
    detail?: { retryAfterSeconds?: number; message?: string },
  ) => {
    if (stopped || ended) {
      return
    }
    ended = true
    stop()
    handlers.onEnd(reason, detail)
  }

  const stop = () => {
    if (stopped) {
      return
    }
    stopped = true
    client.destroy().catch((error) => {
      logger.warn({ err: error }, "Stopping a Telegram personal client failed")
    })
  }

  const dispatchIncomingMessage = async (
    message: Message,
    onResolved: (payload: TelegramPersonalMessagePayload) => void,
    errorLabel: string,
  ): Promise<void> => {
    if (stopped) {
      return
    }
    try {
      const resolvedReply = message.replyToMessage?.id
        ? await resolveReplyMessage(client, message)
        : null
      if (stopped) {
        return
      }
      const payload = toTelegramPersonalPayload(message, own, resolvedReply)
      if (payload) {
        onResolved(payload)
      }
    } catch (error) {
      logger.error({ err: error }, errorLabel)
    }
  }

  client.onNewMessage.add((message: Message) => {
    if (stopped) {
      return
    }
    try {
      const groupEvent = toTelegramGroupEventFromMessage(message)
      if (groupEvent) {
        handlers.onGroupEvent?.(groupEvent)
        return
      }
      if (!message.replyToMessage?.id) {
        const payload = toTelegramPersonalPayload(message, own)
        if (payload) {
          handlers.onMessage(payload)
        }
        return
      }
      dispatchIncomingMessage(
        message,
        handlers.onMessage,
        "Could not read Telegram personal message",
      ).catch(() => undefined)
    } catch (error) {
      logger.error({ err: error }, "Could not read Telegram personal message")
    }
  })

  client.onEditMessage.add((message: Message) => {
    if (stopped || !handlers.onEditMessage) {
      return
    }
    const onEdit = handlers.onEditMessage
    if (!message.replyToMessage?.id) {
      try {
        const payload = toTelegramPersonalPayload(message, own)
        if (payload) {
          onEdit(payload)
        }
      } catch (error) {
        logger.error(
          { err: error },
          "Could not read edited Telegram personal message",
        )
      }
      return
    }
    dispatchIncomingMessage(
      message,
      onEdit,
      "Could not read edited Telegram personal message",
    ).catch(() => undefined)
  })

  client.onChatMemberUpdate.add((update) => {
    if (stopped || !handlers.onGroupEvent) {
      return
    }
    try {
      const groupEvent = toTelegramGroupEventFromMemberUpdate(update)
      if (groupEvent) {
        handlers.onGroupEvent(groupEvent)
      }
    } catch (error) {
      logger.error(
        { err: error },
        "Could not read Telegram personal group member event",
      )
    }
  })

  client.onConnectionState.add((state) => {
    if (stopped) {
      return
    }
    if (state === "connected") {
      handlers.onConnected?.()
    }
  })

  client.onError.add((error) => {
    if (stopped) {
      return
    }
    if (isTelegramPersonalSessionError(error)) {
      end("revoked", {
        message: error instanceof Error ? error.message : "Session revoked",
      })
      return
    }
    const floodSeconds = extractFloodWaitSeconds(error)
    if (floodSeconds !== null && floodSeconds > 60) {
      end("flood_wait", { retryAfterSeconds: floodSeconds })
      return
    }
    logger.warn(
      { err: error, telegramUserId: own.userId },
      "Telegram personal MTProto client error",
    )
  })

  await client.startUpdatesLoop()
  await warmTelegramPeerCache(client)
  handlers.onConnected?.()

  const sync: TelegramSyncHandle = {
    async getContacts() {
      const users = await client.getContacts()
      return users
        .filter((u) => !(u.isSelf || u.isDeleted))
        .map(toTelegramSyncedContact)
    },

    async listGroups() {
      const groups: TelegramPersonalGroupInfo[] = []
      for await (const dialog of client.iterDialogs({ archived: "keep" })) {
        if (dialog.peer.type !== "chat") {
          continue
        }
        const info = toTelegramGroupInfo(dialog.peer)
        if (info) {
          groups.push(info)
        }
      }
      return groups
    },

    async getGroupDetails({ groupId, memberLimit = 200 }) {
      return await fetchTelegramGroupDetails(client, groupId, memberLimit)
    },

    async *iterOneToOneDialogs(limit = 500) {
      let seen = 0
      for await (const dialog of client.iterDialogs({
        limit,
        archived: "exclude",
      }) as AsyncIterable<Dialog>) {
        if (
          dialog.peer.type !== "user" ||
          dialog.peer.isSelf ||
          dialog.peer.isDeleted
        ) {
          continue
        }
        seen += 1
        yield {
          chat: dialog.peer,
          topMessageId: dialog.lastMessage?.id ?? 0,
        }
        if (seen >= limit) {
          break
        }
      }
    },

    async *iterChatHistory(chatId, options) {
      const totalLimit = options?.limit ?? 500
      let remaining = totalLimit
      let offset: { id: number; date: number } | undefined

      for (
        let attempt = 0;
        attempt < 6 && remaining > 0 && !stopped;
        attempt++
      ) {
        let hitFloodWait = false
        try {
          for await (const message of client.iterHistory(chatId, {
            limit: remaining,
            ...(offset ? { offset } : {}),
          })) {
            remaining -= 1
            offset = {
              id: message.id,
              date: Math.floor(message.date.getTime() / 1000),
            }
            const normalized = toTelegramPersonalPayload(message, own)
            if (normalized) {
              yield normalized
            }
          }
          break
        } catch (error) {
          const waitSeconds = extractFloodWaitSeconds(error)
          if (waitSeconds !== null && waitSeconds <= 120 && !stopped) {
            hitFloodWait = true
            logger.warn(
              { chatId, waitSeconds },
              "Telegram history sync hit FLOOD_WAIT; sleeping before resume",
            )
            await sleepWithStop((waitSeconds + 1) * 1000, () => stopped)
          } else {
            throw error
          }
        }
        if (!hitFloodWait) {
          break
        }
      }
    },

    async downloadFileBuffer(fileId) {
      return await downloadTelegramFileWithTimeout(client, fileId, {
        timeoutMs: 20_000,
      })
    },

    async downloadUserAvatar(userId) {
      try {
        const chat = await client.getChat(Number(userId))
        if (!chat.photo) {
          return null
        }
        return await downloadTelegramFileWithTimeout(client, chat.photo.small, {
          timeoutMs: 10_000,
          stallTimeoutMs: 8000,
        })
      } catch {
        return null
      }
    },
  }

  return {
    telegramUserId: own.userId,
    username: own.username,
    stop,
    sync,
  }
}
