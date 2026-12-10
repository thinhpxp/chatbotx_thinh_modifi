import { checkSsrfSafety } from "@chatbotx.io/business/net/ssrf-guard"
import {
  HttpProxyConnectionError,
  performHttpProxyHandshake,
  performSocksHandshake,
  SocksProxyConnectionError,
} from "@fuman/net"
import { connectTcp, connectTls } from "@fuman/node"
import type { TelegramPersonalAuthValue } from "../schema"
import {
  parseTelegramProxyUrl,
  readTelegramProxyUrl,
  telegramProxyPort,
} from "./proxy"

/**
 * Node-only proxy handshake test against a Telegram DC endpoint, exported via
 * `./proxy-check` only (never from package root — AGENTS.md invariant 25).
 */

export type TelegramProxyTestFailure =
  | "invalidUrl"
  | "blocked"
  | "unreachable"
  | "authFailed"
  | "rejected"
  | "telegramUnreachable"
  | "timeout"

export type TelegramProxyTestResult =
  | { ok: true; latencyMs: number }
  | { ok: false; reason: TelegramProxyTestFailure }

/** Official Telegram production DC2 IPv4 endpoint (TCP/MTProto). */
const TELEGRAM_TEST_TARGET = {
  host: "149.154.167.50",
  port: 443,
}

const DEFAULT_TEST_TIMEOUT_MS = 10_000

const probeThroughProxy = async (
  proxyUrl: URL,
  target: { host: string; port: number },
  signal: AbortSignal,
): Promise<void> => {
  const host = proxyUrl.hostname.replace(/^\[|\]$/g, "")
  const port = telegramProxyPort(proxyUrl)
  const auth =
    proxyUrl.username || proxyUrl.password
      ? {
          user: decodeURIComponent(proxyUrl.username),
          password: decodeURIComponent(proxyUrl.password),
        }
      : undefined

  const conn =
    proxyUrl.protocol === "https:"
      ? await connectTls({ address: host, port }, signal)
      : await connectTcp({ address: host, port }, signal)

  try {
    if (proxyUrl.protocol === "socks5:" || proxyUrl.protocol === "socks4:") {
      await performSocksHandshake(
        conn,
        conn,
        {
          host,
          port,
          version: proxyUrl.protocol === "socks4:" ? 4 : 5,
          ...(auth ? { user: auth.user, password: auth.password } : {}),
        },
        { address: target.host, port: target.port },
      )
    } else {
      await performHttpProxyHandshake(
        conn,
        conn,
        {
          host,
          port,
          ...(auth ? { user: auth.user, password: auth.password } : {}),
        },
        { address: target.host, port: target.port },
      )
    }
  } finally {
    try {
      conn.close()
    } catch {
      // ignore close failures during teardown
    }
  }
}

const classifyProxyError = (
  error: unknown,
  aborted: boolean,
): TelegramProxyTestFailure => {
  if (aborted) {
    return "timeout"
  }
  if (error instanceof HttpProxyConnectionError) {
    const msg = error.message.toLowerCase()
    if (msg.includes("407") || msg.includes("auth")) {
      return "authFailed"
    }
    return "rejected"
  }
  if (error instanceof SocksProxyConnectionError) {
    const msg = error.message.toLowerCase()
    if (msg.includes("auth") || msg.includes("username")) {
      return "authFailed"
    }
    if (
      msg.includes("refused") ||
      msg.includes("unreachable") ||
      msg.includes("not allowed")
    ) {
      return "telegramUnreachable"
    }
    return "rejected"
  }
  return "unreachable"
}

export const testTelegramProxy = async (
  value: string,
  options: {
    timeoutMs?: number
    target?: { host: string; port: number }
    skipSsrfCheck?: boolean
  } = {},
): Promise<TelegramProxyTestResult> => {
  let proxyUrl: URL
  try {
    proxyUrl = parseTelegramProxyUrl(value)
  } catch {
    return { ok: false, reason: "invalidUrl" }
  }

  if (!options.skipSsrfCheck) {
    const safety = await checkSsrfSafety(proxyUrl.href)
    if (safety.unsafe) {
      return { ok: false, reason: "blocked" }
    }
  }

  const target = options.target ?? TELEGRAM_TEST_TARGET
  const controller = new AbortController()
  const timer = setTimeout(
    () => controller.abort(),
    options.timeoutMs ?? DEFAULT_TEST_TIMEOUT_MS,
  )
  const startedAt = performance.now()
  try {
    await probeThroughProxy(proxyUrl, target, controller.signal)
    return { ok: true, latencyMs: Math.round(performance.now() - startedAt) }
  } catch (error) {
    return {
      ok: false,
      reason: classifyProxyError(error, controller.signal.aborted),
    }
  } finally {
    clearTimeout(timer)
  }
}

export const testTelegramAccountProxy = async (
  auth: TelegramPersonalAuthValue,
): Promise<TelegramProxyTestResult | null> => {
  const proxyUrl = await readTelegramProxyUrl(auth)
  return proxyUrl ? await testTelegramProxy(proxyUrl) : null
}
