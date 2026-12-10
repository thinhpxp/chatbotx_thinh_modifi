import type { tl } from "@mtcute/core"
import type { TelegramClient } from "@mtcute/core/client.js"
import { logger } from "./logger"

const warmedClients = new WeakMap<TelegramClient, Promise<void>>()

/**
 * Populates the in-memory `MemoryStorage` peer cache with contacts and recent
 * dialogs once per client instance, so `resolvePeer(numericId)` has access hashes
 * across stateless send/lookup worker calls.
 */
export const warmTelegramPeerCache = (
  client: TelegramClient,
  dialogLimit = 200,
): Promise<void> => {
  const existing = warmedClients.get(client)
  if (existing) {
    return existing
  }
  const promise = (async () => {
    try {
      await client.getContacts()
      let count = 0
      for await (const _dialog of client.iterDialogs({ limit: dialogLimit })) {
        count += 1
        if (count >= dialogLimit) {
          break
        }
      }
    } catch (error) {
      logger.warn(
        { err: error },
        "Warming Telegram MTProto peer cache had a partial failure",
      )
    }
  })()
  warmedClients.set(client, promise)
  return promise
}

/**
 * Resolves a marked peer id (or `@username` fallback) to a TL `InputPeer`.
 * If `MemoryStorage` has not seen the peer yet, triggers a one-time cache warm.
 */
export const resolveTelegramPeer = async (
  client: TelegramClient,
  threadId: string,
  username?: string | null,
): Promise<tl.TypeInputPeer | number> => {
  const numericId = Number(threadId)
  if (!Number.isSafeInteger(numericId) || numericId === 0) {
    if (username) {
      return await client.resolvePeer(username)
    }
    throw new Error(`Invalid Telegram peer id: ${threadId}`)
  }
  try {
    return await client.resolvePeer(numericId)
  } catch {
    await warmTelegramPeerCache(client)
    try {
      return await client.resolvePeer(numericId)
    } catch (err) {
      if (username) {
        return await client.resolvePeer(username)
      }
      throw err
    }
  }
}
