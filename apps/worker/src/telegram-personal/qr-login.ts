import {
  integrationTelegramPersonalService,
  TERMINAL_TELEGRAM_PERSONAL_QR_STATUSES,
  type TelegramPersonalQrErrorCode,
  telegramPersonalQrSessionStore,
  userService,
  workspaceMemberService,
} from "@chatbotx.io/business"
import { ChatbotXException } from "@chatbotx.io/business/errors"
import {
  buildTelegramPersonalAuth,
  readTelegramProxyUrl,
  type TelegramPersonalAuthValue,
} from "@chatbotx.io/integration-telegram-personal"
import {
  runTelegramQrLogin,
  TelegramQrLoginError,
} from "@chatbotx.io/integration-telegram-personal/runtime"
import type { LowJobTelegramPersonalQrLogin } from "@chatbotx.io/worker-config"
import { DelayedError, type Job } from "bullmq"
import { normalizeError } from "universal-error-normalizer"
import { env } from "../env"
import { logger } from "../lib/logger"

const CANCEL_POLL_MS = 2000
const PASSWORD_POLL_MS = 400
const QR_LOGIN_DEFER_MS = 5000

const activeLogins = new Set<AbortController>()
let runningLogins = 0

export const abortActiveTelegramQrLogins = (): void => {
  for (const controller of activeLogins) {
    controller.abort()
  }
}

const KNOWN_ERROR_CODES: ReadonlySet<string> =
  new Set<TelegramPersonalQrErrorCode>([
    "channelDuplicated",
    "channelLimitReached",
    "missingPlatformCredential",
    "badPassword",
    "passwordAttemptsExceeded",
    "proxyUnreachable",
  ])

const toErrorCode = (error: unknown): TelegramPersonalQrErrorCode => {
  if (error instanceof ChatbotXException && KNOWN_ERROR_CODES.has(error.code)) {
    return error.code as TelegramPersonalQrErrorCode
  }
  const msg = error instanceof Error ? error.message : ""
  if (msg.includes("Too many 2FA password attempts")) {
    return "passwordAttemptsExceeded"
  }
  return "unknown"
}

const readAccountProxyUrl = async (session: {
  workspaceId: string
  accountId?: string | null
}): Promise<string | null> => {
  if (!session.accountId) {
    return null
  }
  const row = await integrationTelegramPersonalService.findById({
    id: session.accountId,
    workspaceId: session.workspaceId,
  })
  return await readTelegramProxyUrl(row.auth as TelegramPersonalAuthValue)
}

const waitForSubmittedPassword = async (
  sessionId: string,
  signal: AbortSignal,
): Promise<string> => {
  while (!signal.aborted) {
    const submitted =
      await telegramPersonalQrSessionStore.takePassword(sessionId)
    if (submitted !== null) {
      return submitted
    }
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        signal.removeEventListener("abort", onAbort)
        resolve()
      }, PASSWORD_POLL_MS)
      const onAbort = () => {
        clearTimeout(timer)
        reject(new DOMException("Aborted", "AbortError"))
      }
      signal.addEventListener("abort", onAbort, { once: true })
    })
  }
  throw new DOMException("Aborted", "AbortError")
}

export const processTelegramPersonalQrLogin = async (
  sessionId: string,
): Promise<void> => {
  const session = await telegramPersonalQrSessionStore.getById(sessionId)
  if (!session || TERMINAL_TELEGRAM_PERSONAL_QR_STATUSES.has(session.status)) {
    return
  }
  if (await telegramPersonalQrSessionStore.isCancelRequested(sessionId)) {
    await telegramPersonalQrSessionStore.update(sessionId, {
      status: "cancelled",
    })
    return
  }

  const ownerId = await workspaceMemberService.findOwnerUserIdByWorkspaceId({
    workspaceId: session.workspaceId,
  })
  if (!ownerId) {
    await telegramPersonalQrSessionStore.update(sessionId, {
      status: "failed",
      errorCode: "unknown",
    })
    return
  }

  const appCredentials =
    await integrationTelegramPersonalService.resolveAppCredentials(ownerId)
  if (!appCredentials) {
    await telegramPersonalQrSessionStore.update(sessionId, {
      status: "failed",
      errorCode: "missingPlatformCredential",
    })
    return
  }

  const controller = new AbortController()
  activeLogins.add(controller)
  const cancelPoll = setInterval(() => {
    telegramPersonalQrSessionStore
      .isCancelRequested(sessionId)
      .then((cancelled) => {
        if (cancelled) {
          controller.abort()
        }
      })
      .catch(() => undefined)
  }, CANCEL_POLL_MS)

  try {
    const result = await runTelegramQrLogin({
      apiId: appCredentials.apiId,
      apiHash: appCredentials.apiHash,
      proxyUrl: await readAccountProxyUrl(session),
      signal: controller.signal,
      onQr: async ({ qrImage, expiresAt }) => {
        await telegramPersonalQrSessionStore.update(sessionId, {
          status: "qr",
          qrImage,
          qrExpiresAt: expiresAt,
        })
      },
      onScanned: async () => {
        await telegramPersonalQrSessionStore.update(sessionId, {
          status: "scanned",
          qrImage: null,
        })
      },
      onPasswordRequired: async ({ hint, attempt }) => {
        await telegramPersonalQrSessionStore.update(sessionId, {
          status: "password_required",
          qrImage: null,
          passwordHint: hint,
          passwordAttempts: attempt,
        })
      },
      onInvalidPassword: async (attempt) => {
        await telegramPersonalQrSessionStore.update(sessionId, {
          status: "password_required",
          passwordAttempts: attempt,
          errorCode: "badPassword",
        })
      },
      readPassword: (signal) => waitForSubmittedPassword(sessionId, signal),
    })

    const auth = await buildTelegramPersonalAuth(result.telegramUserId, {
      stringSession: result.stringSession,
      apiId: result.apiId,
      apiHash: result.apiHash,
    })

    const connected = await integrationTelegramPersonalService.connectFromQr({
      workspaceId: session.workspaceId,
      ownerId,
      actorUserId: session.userId,
      telegramUserId: result.telegramUserId,
      auth,
      profile: {
        displayName: result.name,
        username: result.username,
        avatar: result.avatar,
        phoneNumber: result.phoneNumber,
      },
    })

    try {
      await userService.recordConnectionAuthorization({
        userId: session.userId,
        provider: "telegramPersonal",
        auth,
        phase: connected.reconnected
          ? "reconnectValidated"
          : "authorizationObtained",
        workspaceId: session.workspaceId,
      })
    } catch (error) {
      logger.warn(
        { err: error, workspaceId: session.workspaceId },
        "Could not back up the Telegram personal authorization",
      )
    }

    await telegramPersonalQrSessionStore.update(sessionId, {
      status: "connected",
      scannedName: result.name,
      inboxId: connected.inboxId,
      integrationId: connected.integrationId,
      reconnected: connected.reconnected,
      errorCode: null,
    })
  } catch (error) {
    if (error instanceof TelegramQrLoginError) {
      const errorCode = toErrorCode(error)
      await telegramPersonalQrSessionStore.update(sessionId, {
        status: error.outcome,
        ...(error.outcome === "failed" ? { errorCode } : {}),
      })
      if (error.outcome === "failed") {
        logger.warn(
          { err: normalizeError(error), workspaceId: session.workspaceId },
          "Telegram personal QR login failed",
        )
      }
      return
    }
    const errorCode = toErrorCode(error)
    if (errorCode === "unknown") {
      logger.error(
        { err: normalizeError(error), workspaceId: session.workspaceId },
        "Storing a Telegram personal QR login failed",
      )
    }
    await telegramPersonalQrSessionStore.update(sessionId, {
      status: "failed",
      errorCode,
    })
  } finally {
    clearInterval(cancelPoll)
    activeLogins.delete(controller)
  }
}

export const runTelegramPersonalQrLoginJob = async (
  job: Pick<Job, "moveToDelayed">,
  token: string | undefined,
  data: LowJobTelegramPersonalQrLogin["data"],
): Promise<void> => {
  const maxConcurrency = env.TELEGRAM_PERSONAL_QR_CONCURRENCY
  if (runningLogins >= maxConcurrency && token) {
    await job.moveToDelayed(Date.now() + QR_LOGIN_DEFER_MS, token)
    throw new DelayedError()
  }
  runningLogins += 1
  try {
    const session = await telegramPersonalQrSessionStore.getById(data.sessionId)
    if (!session) {
      logger.warn(
        { sessionId: data.sessionId },
        "Telegram personal QR login session not found",
      )
      return
    }
    if (session.workspaceId !== data.workspaceId) {
      logger.warn(
        { sessionId: data.sessionId, workspaceId: data.workspaceId },
        "Telegram personal QR login job names another workspace",
      )
      return
    }
    await processTelegramPersonalQrLogin(data.sessionId)
  } finally {
    runningLogins -= 1
  }
}
