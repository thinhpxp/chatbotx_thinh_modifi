import QRCode from "qrcode"
import { createMtClient } from "../lib/mtcute-runtime"

export type TelegramQrLoginOutcome = "expired" | "cancelled" | "failed"

export class TelegramQrLoginError extends Error {
  readonly outcome: TelegramQrLoginOutcome
  constructor(outcome: TelegramQrLoginOutcome, message?: string) {
    super(message ?? outcome)
    this.outcome = outcome
  }
}

export type TelegramQrLoginResult = {
  telegramUserId: string
  username: string | null
  name: string
  phoneNumber: string | null
  avatar: string | null
  stringSession: string
  apiId: number
  apiHash: string
}

export type RunTelegramQrLoginOptions = {
  apiId: number
  apiHash: string
  proxyUrl?: string | null
  signal?: AbortSignal
  timeoutMs?: number
  maxPasswordAttempts?: number
  onQr: (qr: { qrImage: string; expiresAt: string }) => void | Promise<void>
  onScanned?: () => void | Promise<void>
  onPasswordRequired?: (info: {
    hint: string | null
    attempt: number
  }) => void | Promise<void>
  onInvalidPassword?: (attempt: number) => void | Promise<void>
  readPassword: (signal: AbortSignal) => Promise<string>
}

const DEFAULT_LOGIN_TIMEOUT_MS = 3 * 60 * 1000
const DEFAULT_MAX_PASSWORD_ATTEMPTS = 3

const toDisplayName = (user: {
  firstName: string
  lastName: string | null
  username: string | null
  id: number
}): string => {
  const full = [user.firstName, user.lastName]
    .filter((part): part is string => Boolean(part?.trim()))
    .join(" ")
    .trim()
  if (full) {
    return full
  }
  if (user.username) {
    return `@${user.username}`
  }
  return String(user.id)
}

const renderQrPngBase64 = async (loginUrl: string): Promise<string> => {
  const dataUrl = await QRCode.toDataURL(loginUrl, {
    type: "image/png",
    margin: 2,
    width: 320,
    errorCorrectionLevel: "M",
  })
  const prefix = "data:image/png;base64,"
  return dataUrl.startsWith(prefix) ? dataUrl.slice(prefix.length) : dataUrl
}

/**
 * Runs Telegram's native MTProto QR login (`auth.exportLoginToken` + auto DC
 * migration + optional SRP 2FA cloud password) and returns the exported
 * `stringSession` ready for AES-GCM storage.
 */
export const runTelegramQrLogin = async (
  options: RunTelegramQrLoginOptions,
): Promise<TelegramQrLoginResult> => {
  const controller = new AbortController()
  const onParentAbort = () => controller.abort(options.signal?.reason)
  if (options.signal?.aborted) {
    throw new TelegramQrLoginError("cancelled")
  }
  options.signal?.addEventListener("abort", onParentAbort, { once: true })

  const timeoutMs = options.timeoutMs ?? DEFAULT_LOGIN_TIMEOUT_MS
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort(new Error("Telegram QR login timed out"))
  }, timeoutMs)

  const client = createMtClient({
    apiId: options.apiId,
    apiHash: options.apiHash,
    proxyUrl: options.proxyUrl,
    disableUpdates: true,
  })

  const maxAttempts =
    options.maxPasswordAttempts ?? DEFAULT_MAX_PASSWORD_ATTEMPTS
  let passwordAttempt = 0

  try {
    await client.connect()
    const user = await client.signInQr({
      abortSignal: controller.signal,
      onUrlUpdated: async (url, expires) => {
        const qrImage = await renderQrPngBase64(url)
        await options.onQr({
          qrImage,
          expiresAt: expires.toISOString(),
        })
      },
      onQrScanned: async () => {
        await options.onScanned?.()
      },
      password: async () => {
        passwordAttempt += 1
        if (passwordAttempt > maxAttempts) {
          throw new TelegramQrLoginError(
            "failed",
            "Too many invalid 2FA password attempts",
          )
        }
        let hint: string | null = null
        try {
          hint = await client.getPasswordHint()
        } catch {
          hint = null
        }
        await options.onPasswordRequired?.({ hint, attempt: passwordAttempt })
        return await options.readPassword(controller.signal)
      },
      invalidPasswordCallback: async () => {
        await options.onInvalidPassword?.(passwordAttempt)
        if (passwordAttempt >= maxAttempts) {
          controller.abort(
            new TelegramQrLoginError("failed", "Invalid 2FA password"),
          )
        }
      },
    })

    const stringSession = await client.exportSession()
    return {
      telegramUserId: String(user.id),
      username: user.username ?? null,
      name: toDisplayName(user),
      phoneNumber: user.phoneNumber ?? null,
      avatar: null,
      stringSession,
      apiId: options.apiId,
      apiHash: options.apiHash,
    }
  } catch (error) {
    if (error instanceof TelegramQrLoginError) {
      throw error
    }
    if (timedOut) {
      throw new TelegramQrLoginError("expired", "Telegram QR login expired")
    }
    if (options.signal?.aborted) {
      throw new TelegramQrLoginError("cancelled", "Telegram QR login cancelled")
    }
    throw new TelegramQrLoginError(
      "failed",
      error instanceof Error ? error.message : "Telegram QR login failed",
    )
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener("abort", onParentAbort)
    await client.destroy().catch(() => undefined)
  }
}
