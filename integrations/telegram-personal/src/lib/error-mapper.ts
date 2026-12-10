import { ChannelError, ChannelErrorCategory } from "@chatbotx.io/sdk"
import { tl } from "@mtcute/core"

export const TELEGRAM_SESSION_INVALID_CODE = "telegram_personal_session_invalid"

const NETWORK_ERROR_NAMES = new Set(["AbortError", "TimeoutError"])
const NETWORK_ERROR_CODES = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "ETIMEDOUT",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "ENETUNREACH",
])

const SESSION_ERROR_NAMES = new Set([
  "AUTH_KEY_UNREGISTERED",
  "AUTH_KEY_INVALID",
  "AUTH_KEY_PERM_EMPTY",
  "SESSION_REVOKED",
  "SESSION_EXPIRED",
  "USER_DEACTIVATED",
  "USER_DEACTIVATED_BAN",
])

const INVALID_RECIPIENT_NAMES = new Set([
  "USER_IS_BLOCKED",
  "INPUT_USER_DEACTIVATED",
  "PEER_ID_INVALID",
  "USER_ID_INVALID",
  "CHANNEL_PRIVATE",
  "CHANNEL_INVALID",
  "CHAT_ID_INVALID",
  "CHAT_WRITE_FORBIDDEN",
  "CHAT_RESTRICTED",
])

const FLOOD_WAIT_PATTERN = /^FLOOD_(?:PREMIUM_)?WAIT_(\d+)$/
const FLOOD_WAIT_MESSAGE_PATTERN = /FLOOD_(?:PREMIUM_)?WAIT_(\d+)/

const wrap = (
  error: unknown,
  message: string,
  category: ChannelErrorCategory,
  extra?: { code?: string | number; retryAfterMs?: number },
): ChannelError =>
  new ChannelError(message, category, {
    ...(extra?.code === undefined ? {} : { code: extra.code }),
    ...(extra?.retryAfterMs === undefined
      ? {}
      : { retryAfterMs: extra.retryAfterMs }),
    type: "telegramPersonalError",
  }).setOriginError(error) as ChannelError

const extractRpcText = (error: unknown): string | null => {
  if (tl.RpcError.is(error)) {
    return error.text
  }
  if (
    error &&
    typeof error === "object" &&
    "text" in error &&
    typeof (error as { text?: unknown }).text === "string"
  ) {
    return (error as { text: string }).text
  }
  return null
}

const isNetworkError = (error: unknown): boolean => {
  if (!(error instanceof Error)) {
    return false
  }
  if (NETWORK_ERROR_NAMES.has(error.name)) {
    return true
  }
  const code = (error as { code?: unknown }).code
  return typeof code === "string" && NETWORK_ERROR_CODES.has(code)
}

export const isTelegramPersonalSessionError = (error: unknown): boolean => {
  if (
    error instanceof ChannelError &&
    error.category === ChannelErrorCategory.AUTH_FAILED
  ) {
    return true
  }
  const text = extractRpcText(error)
  return Boolean(text && SESSION_ERROR_NAMES.has(text))
}

export const extractFloodWaitSeconds = (error: unknown): number | null => {
  const text = extractRpcText(error)
  if (error && typeof error === "object" && "seconds" in error) {
    const rawSeconds = (error as { seconds?: unknown }).seconds
    if (
      typeof rawSeconds === "number" &&
      Number.isFinite(rawSeconds) &&
      rawSeconds > 0 &&
      (!text || text.includes("FLOOD_"))
    ) {
      return rawSeconds
    }
  }
  if (text) {
    const match = FLOOD_WAIT_PATTERN.exec(text)
    if (match) {
      const seconds = Number(match[1])
      if (Number.isFinite(seconds) && seconds > 0) {
        return seconds
      }
    }
  }
  if (error instanceof Error) {
    const msgMatch = FLOOD_WAIT_MESSAGE_PATTERN.exec(error.message)
    if (msgMatch) {
      const seconds = Number(msgMatch[1])
      if (Number.isFinite(seconds) && seconds > 0) {
        return seconds
      }
    }
  }
  return null
}

export const toTelegramPersonalLoginError = (error: unknown): ChannelError => {
  if (error instanceof ChannelError) {
    return error
  }
  const text = extractRpcText(error)
  if (text && SESSION_ERROR_NAMES.has(text)) {
    return wrap(
      error,
      "Telegram no longer accepts this session; please scan the QR code again",
      ChannelErrorCategory.AUTH_FAILED,
      { code: TELEGRAM_SESSION_INVALID_CODE },
    )
  }
  const floodSeconds = extractFloodWaitSeconds(error)
  if (floodSeconds !== null) {
    return wrap(
      error,
      `Telegram rate limit: retry after ${floodSeconds}s`,
      ChannelErrorCategory.RATE_LIMITED,
      { code: text ?? "FLOOD_WAIT", retryAfterMs: floodSeconds * 1000 },
    )
  }
  return wrap(
    error,
    "Could not connect to Telegram right now",
    ChannelErrorCategory.NETWORK_ERROR,
  )
}

export const toTelegramPersonalChannelError = (
  error: unknown,
): ChannelError => {
  if (error instanceof ChannelError) {
    return error
  }
  const text = extractRpcText(error)
  if (text) {
    if (SESSION_ERROR_NAMES.has(text)) {
      return wrap(
        error,
        "Telegram session expired or revoked",
        ChannelErrorCategory.AUTH_FAILED,
        { code: TELEGRAM_SESSION_INVALID_CODE },
      )
    }
    const floodSeconds = extractFloodWaitSeconds(error)
    if (floodSeconds !== null) {
      return wrap(
        error,
        `Telegram rate limit: wait ${floodSeconds}s`,
        ChannelErrorCategory.RATE_LIMITED,
        { code: text, retryAfterMs: floodSeconds * 1000 },
      )
    }
    if (text === "PEER_FLOOD" || text === "TOO_REQUESTS") {
      return wrap(
        error,
        "Telegram restricted sending due to spam/flood limits",
        ChannelErrorCategory.RATE_LIMITED,
        { code: text },
      )
    }
    if (INVALID_RECIPIENT_NAMES.has(text)) {
      return wrap(
        error,
        `Telegram rejected recipient or chat (${text})`,
        ChannelErrorCategory.INVALID_RECIPIENT,
        { code: text },
      )
    }
  }
  if (isNetworkError(error)) {
    return wrap(
      error,
      "Telegram network connection failed",
      ChannelErrorCategory.NETWORK_ERROR,
    )
  }
  return wrap(
    error,
    error instanceof Error ? error.message : "Telegram personal error",
    ChannelErrorCategory.UNKNOWN,
  )
}
