import { encryptUtils } from "@chatbotx.io/encryption"
import { z } from "zod"
import type { TelegramPersonalAuthValue } from "../schema"

/**
 * Forward proxy configuration for personal Telegram accounts (`http://`,
 * `https://`, `socks5://`, `socks4://`). Stored encrypted in `auth.proxy` and
 * never echoed in errors or logs. No `node:` imports here so builder Edge
 * router graphs remain clean (AGENTS.md invariant 25).
 */

export type TelegramProxySummary = {
  host: string
  port: number
  protocol: "http" | "https" | "socks4" | "socks5"
  hasAuth: boolean
}

const PROXY_PROTOCOLS: ReadonlySet<string> = new Set([
  "http:",
  "https:",
  "socks5:",
  "socks4:",
])

const DEFAULT_PORTS: Readonly<Record<string, number>> = {
  "http:": 80,
  "https:": 443,
  "socks5:": 1080,
  "socks4:": 1080,
}

export class TelegramProxyUrlError extends Error {
  constructor() {
    super(
      "The proxy must be an http://, https://, socks4://, or socks5:// URL with a host",
    )
    this.name = "TelegramProxyUrlError"
  }
}

export const parseTelegramProxyUrl = (value: string): URL => {
  let url: URL
  try {
    url = new URL(value.trim())
  } catch {
    throw new TelegramProxyUrlError()
  }
  const hasOnlyOrigin =
    (url.pathname === "/" || url.pathname === "") && !url.search && !url.hash
  if (!(PROXY_PROTOCOLS.has(url.protocol) && url.hostname && hasOnlyOrigin)) {
    throw new TelegramProxyUrlError()
  }
  return url
}

export const telegramProxyPort = (url: URL): number =>
  url.port ? Number(url.port) : (DEFAULT_PORTS[url.protocol] ?? 1080)

export const describeTelegramProxy = (value: string): TelegramProxySummary => {
  const url = parseTelegramProxyUrl(value)
  const protocol = url.protocol.slice(0, -1) as TelegramProxySummary["protocol"]
  return {
    host: url.hostname.replace(/^\[|\]$/g, ""),
    port: telegramProxyPort(url),
    protocol,
    hasAuth: Boolean(url.username || url.password),
  }
}

const proxyAad = (telegramUserId: string): string =>
  `telegramPersonal:proxy:${telegramUserId}`

const proxyValueSchema = z.string().min(1)

export const encryptTelegramProxy = (
  telegramUserId: string,
  proxyUrl: string,
) => {
  const parsed = parseTelegramProxyUrl(proxyUrl)
  return encryptUtils.encryptObject(parsed.href, proxyAad(telegramUserId))
}

export const readTelegramProxyUrl = async (
  auth: TelegramPersonalAuthValue,
): Promise<string | null> => {
  if (!auth.proxy) {
    return null
  }
  return await encryptUtils.decryptObject(
    auth.proxy,
    proxyValueSchema,
    proxyAad(auth.telegramUserId),
  )
}
