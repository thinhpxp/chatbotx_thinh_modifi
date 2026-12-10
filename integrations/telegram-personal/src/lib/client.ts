import type { TelegramClient } from "@mtcute/core/client.js"
import type { TelegramPersonalAuthValue } from "../schema"
import { toTelegramPersonalLoginError } from "./error-mapper"
import { createTelegramMtClient } from "./mtcute-factory"
import { readTelegramProxyUrl } from "./proxy"
import { readTelegramPersonalSession } from "./session"

const API_TTL_MS = 10 * 60 * 1000

type CachedApi = {
  fingerprint: string
  client: Promise<TelegramClient>
  expiresAt: number
}

const apiCache = new Map<string, CachedApi>()

const sessionFingerprint = (auth: TelegramPersonalAuthValue): string =>
  [
    auth.session.iv,
    auth.session.tag,
    auth.proxy ? `${auth.proxy.iv}:${auth.proxy.tag}` : "direct",
  ].join(":")

/**
 * Creates a fresh MTProto client authenticated with the account's stored
 * stringSession (through the account's proxy when configured) without the cache.
 */
export const loginWithTelegramSession = async (
  auth: TelegramPersonalAuthValue,
  options: { disableUpdates?: boolean } = {},
): Promise<TelegramClient> => {
  const [session, proxyUrl] = await Promise.all([
    readTelegramPersonalSession(auth),
    readTelegramProxyUrl(auth),
  ])
  const client = createTelegramMtClient({
    apiId: session.apiId,
    apiHash: session.apiHash,
    proxyUrl,
    disableUpdates: options.disableUpdates ?? true,
  })
  try {
    await client.importSession(session.stringSession, true)
    await client.connect()
    return client
  } catch (error) {
    await client.destroy().catch(() => undefined)
    throw toTelegramPersonalLoginError(error)
  }
}

const sweepExpired = (now: number): void => {
  for (const [key, entry] of apiCache) {
    if (entry.expiresAt <= now) {
      apiCache.delete(key)
      entry.client.then((client) => client.destroy()).catch(() => undefined)
    }
  }
}

/**
 * Shared non-updating MTProto client per account for sends/lookups within a
 * worker process. In MTProto, multiple short-lived RPC connections with the
 * same auth key do not replace each other's listener socket.
 */
export const getTelegramApi = (
  auth: TelegramPersonalAuthValue,
): Promise<TelegramClient> => {
  const now = Date.now()
  const fingerprint = sessionFingerprint(auth)
  const cached = apiCache.get(auth.telegramUserId)
  if (cached && cached.fingerprint === fingerprint && cached.expiresAt > now) {
    return cached.client
  }
  if (cached) {
    apiCache.delete(auth.telegramUserId)
    cached.client.then((client) => client.destroy()).catch(() => undefined)
  }
  sweepExpired(now)
  const entry: CachedApi = {
    fingerprint,
    client: loginWithTelegramSession(auth, { disableUpdates: true }),
    expiresAt: now + API_TTL_MS,
  }
  apiCache.set(auth.telegramUserId, entry)
  entry.client.catch(() => {
    if (apiCache.get(auth.telegramUserId) === entry) {
      apiCache.delete(auth.telegramUserId)
    }
  })
  return entry.client
}

export const forgetTelegramApi = (telegramUserId: string): void => {
  const cached = apiCache.get(telegramUserId)
  if (cached) {
    apiCache.delete(telegramUserId)
    cached.client.then((client) => client.destroy()).catch(() => undefined)
  }
}
