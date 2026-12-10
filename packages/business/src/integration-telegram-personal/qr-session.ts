import { type EncryptedData, encryptUtils } from "@chatbotx.io/encryption"
import { distributedStore } from "@chatbotx.io/redis"
import { createId } from "@chatbotx.io/utils"
import { z } from "zod"

/**
 * One QR login (and optional 2FA password step) for a personal Telegram
 * account. Stored ephemerally in Redis so the builder polls state while the
 * worker drives the live MTProto session.
 */
export const telegramPersonalQrStatuses = z.enum([
  "pending",
  "qr",
  "scanned",
  "password_required",
  "connected",
  "expired",
  "cancelled",
  "failed",
])
export type TelegramPersonalQrStatus = z.infer<
  typeof telegramPersonalQrStatuses
>

export const TERMINAL_TELEGRAM_PERSONAL_QR_STATUSES: ReadonlySet<TelegramPersonalQrStatus> =
  new Set(["connected", "expired", "cancelled", "failed"])

export const telegramPersonalQrErrorCodes = z.enum([
  "channelDuplicated",
  "channelLimitReached",
  "qrNotReady",
  "badPassword",
  "passwordAttemptsExceeded",
  "missingPlatformCredential",
  "proxyUnreachable",
  "unknown",
])
export type TelegramPersonalQrErrorCode = z.infer<
  typeof telegramPersonalQrErrorCodes
>

export const telegramPersonalQrSessionSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  userId: z.string(),
  accountId: z.string().nullish(),
  status: telegramPersonalQrStatuses,
  qrImage: z.string().nullable(),
  qrExpiresAt: z.string().nullable(),
  passwordHint: z.string().nullable(),
  passwordAttempts: z.number().int().nonnegative(),
  scannedName: z.string().nullable(),
  inboxId: z.string().nullable(),
  integrationId: z.string().nullable(),
  reconnected: z.boolean(),
  errorCode: telegramPersonalQrErrorCodes.nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type TelegramPersonalQrSession = z.infer<
  typeof telegramPersonalQrSessionSchema
>

const SESSION_TTL_SECONDS = 10 * 60
const PASSWORD_TTL_SECONDS = 3 * 60
const PENDING_TIMEOUT_MS = 60 * 1000

const passwordEnvelopeSchema = z.object({
  password: z.string(),
})

const isStalePending = (session: TelegramPersonalQrSession): boolean =>
  session.status === "pending" &&
  Date.now() - Date.parse(session.createdAt) > PENDING_TIMEOUT_MS

const sessionKey = (id: string) => `telegram-personal:qr:${id}`
const cancelKey = (id: string) => `telegram-personal:qr-cancel:${id}`
const passwordKey = (id: string) => `telegram-personal:qr-2fa:${id}`
const currentKey = (workspaceId: string) =>
  `telegram-personal:qr-current:${workspaceId}`
const passwordAad = (id: string) => `telegramPersonal:2fa:${id}`

const read = async (id: string): Promise<TelegramPersonalQrSession | null> => {
  const raw = await distributedStore.get<unknown>(sessionKey(id))
  const parsed = telegramPersonalQrSessionSchema.safeParse(raw)
  return parsed.success ? parsed.data : null
}

export const telegramPersonalQrSessionStore = {
  async create(input: {
    workspaceId: string
    userId: string
    accountId?: string | null
  }): Promise<TelegramPersonalQrSession> {
    const now = new Date().toISOString()
    const session: TelegramPersonalQrSession = {
      id: createId(),
      workspaceId: input.workspaceId,
      userId: input.userId,
      accountId: input.accountId ?? null,
      status: "pending",
      qrImage: null,
      qrExpiresAt: null,
      passwordHint: null,
      passwordAttempts: 0,
      scannedName: null,
      inboxId: null,
      integrationId: null,
      reconnected: false,
      errorCode: null,
      createdAt: now,
      updatedAt: now,
    }
    const previousId = await distributedStore.get<string>(
      currentKey(input.workspaceId),
    )
    if (previousId) {
      await this.requestCancel(previousId)
    }
    await distributedStore.put(
      sessionKey(session.id),
      session,
      SESSION_TTL_SECONDS,
    )
    await distributedStore.put(
      currentKey(input.workspaceId),
      session.id,
      SESSION_TTL_SECONDS,
    )
    return session
  },

  async get(props: {
    id: string
    workspaceId: string
  }): Promise<TelegramPersonalQrSession | null> {
    const session = await read(props.id)
    if (session?.workspaceId !== props.workspaceId) {
      return null
    }
    if (!isStalePending(session)) {
      return session
    }
    await this.requestCancel(session.id)
    return (
      (await this.update(session.id, {
        status: "failed",
        errorCode: "qrNotReady",
      })) ?? session
    )
  },

  getById: read,

  async update(
    id: string,
    patch: Partial<
      Omit<
        TelegramPersonalQrSession,
        "id" | "workspaceId" | "userId" | "createdAt"
      >
    >,
  ): Promise<TelegramPersonalQrSession | null> {
    const current = await read(id)
    if (!current) {
      return null
    }
    const connectedAfterCancel =
      current.status === "cancelled" && patch.status === "connected"
    if (
      TERMINAL_TELEGRAM_PERSONAL_QR_STATUSES.has(current.status) &&
      !connectedAfterCancel
    ) {
      return current
    }
    const next: TelegramPersonalQrSession = {
      ...current,
      ...patch,
      ...(patch.status &&
      TERMINAL_TELEGRAM_PERSONAL_QR_STATUSES.has(patch.status)
        ? { qrImage: null }
        : {}),
      updatedAt: new Date().toISOString(),
    }
    await distributedStore.put(sessionKey(id), next, SESSION_TTL_SECONDS)
    if (TERMINAL_TELEGRAM_PERSONAL_QR_STATUSES.has(next.status)) {
      await distributedStore.take(passwordKey(id)).catch(() => undefined)
    }
    return next
  },

  async submitPassword(input: {
    id: string
    workspaceId: string
    password: string
  }): Promise<TelegramPersonalQrSession | null> {
    const current = await this.get({
      id: input.id,
      workspaceId: input.workspaceId,
    })
    if (current?.status !== "password_required") {
      return null
    }
    const encrypted = await encryptUtils.encryptObject(
      { password: input.password },
      passwordAad(input.id),
    )
    await distributedStore.put(
      passwordKey(input.id),
      encrypted,
      PASSWORD_TTL_SECONDS,
    )
    return await this.update(input.id, { errorCode: null })
  },

  async takePassword(id: string): Promise<string | null> {
    const encrypted = await distributedStore.take<EncryptedData>(
      passwordKey(id),
    )
    if (!encrypted) {
      return null
    }
    const parsed = await encryptUtils.decryptObject(
      encrypted,
      passwordEnvelopeSchema,
      passwordAad(id),
    )
    return parsed.password
  },

  async requestCancel(id: string): Promise<void> {
    await distributedStore.put(cancelKey(id), true, SESSION_TTL_SECONDS)
  },

  async isCancelRequested(id: string): Promise<boolean> {
    return await distributedStore.exists(cancelKey(id))
  },
}
