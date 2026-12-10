import {
  buildContext,
  coexistService,
  inboxService,
} from "@chatbotx.io/business"
import type { CoexistSyncRunModel } from "@chatbotx.io/database/types"
import {
  extractFloodWaitSeconds,
  type TelegramPersonalAuthValue,
  type TelegramPersonalMessagePayload,
  telegramPersonalAuthSchema,
  toTelegramPersonalIncomingMessage,
} from "@chatbotx.io/integration-telegram-personal"
import type { TelegramSyncHandle } from "@chatbotx.io/integration-telegram-personal/runtime"
import type { IncomingContact } from "@chatbotx.io/sdk"
import { channelTypes } from "@chatbotx.io/utils/channel"
import pLimit from "p-limit"
import {
  applyCoexistActivityUpdates,
  bulkImportContacts,
  bulkImportMessages,
  type CoexistActivityUpdate,
  createHistoricalIdFactory,
  type HistoricalIdFactory,
  type HistoricalMessage,
} from "../integration/handlers/coexist/bulk-historical-import"
import { logger } from "../lib/logger"

export const TELEGRAM_HISTORY_WINDOW_MS = 90 * 24 * 60 * 60 * 1000
export const TELEGRAM_HISTORY_MAX_ATTEMPTS = 5
const HOLD_CHECK_MS = 5000
const MEDIA_CONCURRENCY = 2
const DIALOG_PACE_MS = 300

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const LEADING_PLUS_PATTERN = /^\+/
const CHANNEL = channelTypes.enum.telegramPersonal

export type TelegramHistoryTarget = {
  id: string
  workspaceId: string
}

export type TelegramHistorySource = {
  sync: Pick<
    TelegramSyncHandle,
    "iterOneToOneDialogs" | "iterChatHistory" | "downloadFileBuffer"
  >
}

type ImportScope = {
  workspaceId: string
  runId: string
  auth: TelegramPersonalAuthValue
  aiReadsSyncedHistory: boolean
  inbox: NonNullable<Awaited<ReturnType<typeof inboxService.find>>>
  ctx: Awaited<ReturnType<typeof buildContext<TelegramPersonalAuthValue>>>
  idFactory: HistoricalIdFactory
  cutoff: number
}

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : "Unknown Telegram history error"

const toHistoricalMessages = async (
  scope: ImportScope,
  messages: TelegramPersonalMessagePayload[],
  downloadFileBuffer: (fileId: string) => Promise<Buffer>,
): Promise<HistoricalMessage[]> => {
  const limit = pLimit(MEDIA_CONCURRENCY)
  const items = await Promise.all(
    messages.map((message) =>
      limit(async (): Promise<HistoricalMessage> => {
        const createdAt = message.ts ? new Date(message.ts) : new Date()
        return {
          ...(await toTelegramPersonalIncomingMessage(
            scope.ctx,
            message,
            downloadFileBuffer,
          )),
          createdAt,
        }
      }),
    ),
  )
  return items
}

const loadScope = async (
  target: TelegramHistoryTarget,
  run: CoexistSyncRunModel,
  now: number,
): Promise<ImportScope | null> => {
  const integration = await coexistService.findIntegrationForCoexist({
    workspaceId: target.workspaceId,
    integrationId: target.id,
    channel: CHANNEL,
  })
  if (integration?.channel !== CHANNEL || !integration.coexistEnabled) {
    return null
  }
  const inbox = await inboxService.find({ where: { id: integration.inboxId } })
  if (!inbox) {
    return null
  }
  const auth = telegramPersonalAuthSchema.parse(integration.auth)
  return {
    workspaceId: target.workspaceId,
    runId: run.id,
    auth,
    aiReadsSyncedHistory: integration.coexistAiReadsSyncedHistory,
    inbox,
    ctx: await buildContext<TelegramPersonalAuthValue>({
      workspaceId: target.workspaceId,
      integrationType: CHANNEL,
      integration: { ...integration, auth },
    }),
    idFactory: createHistoricalIdFactory(),
    cutoff: now - TELEGRAM_HISTORY_WINDOW_MS,
  }
}

type RunExpect = { status: "running"; claimToken: string | null }

export const runTelegramPersonalHistorySync = async (input: {
  runId: string
  target: TelegramHistoryTarget
  source: TelegramHistorySource
  isHeld: () => boolean
  now?: () => number
}): Promise<void> => {
  const now = input.now ?? Date.now
  const run = await coexistService.claimRunWithNewToken({ runId: input.runId })
  if (!run) {
    return
  }
  const expect: RunExpect = { status: "running", claimToken: run.claimToken }
  const attempts = (run.attempts ?? 0) + 1
  if (attempts > TELEGRAM_HISTORY_MAX_ATTEMPTS) {
    await coexistService.markFailed({
      runId: run.id,
      currentError: "Telegram history sync gave up after several attempts",
      expect,
    })
    return
  }

  const startedAt = now()
  const scope = await loadScope(input.target, run, startedAt)
  if (!scope) {
    await coexistService.markFailed({
      runId: run.id,
      currentError: "Telegram personal account not found or history sync off",
      expect,
    })
    return
  }

  let aborted = false
  let lostHold = false
  let turnedOff = false
  let holdTicks = 0
  const holdCheck = setInterval(() => {
    if (!input.isHeld()) {
      lostHold = true
      aborted = true
      return
    }
    holdTicks += 1
    if (holdTicks % 3 === 0 && !aborted) {
      coexistService
        .updateProgress({
          runId: run.id,
          fields: { lastHeartbeatAt: new Date() },
          expect,
        })
        .catch(() => undefined)
    }
  }, HOLD_CHECK_MS)

  const progress = async (
    fields: Parameters<typeof coexistService.updateProgress>[0]["fields"],
  ): Promise<boolean> => {
    const kept = await coexistService.updateProgress({
      runId: run.id,
      fields: { ...fields, lastHeartbeatAt: new Date() },
      expect,
    })
    if (kept === 0) {
      turnedOff = true
      aborted = true
    }
    return kept > 0
  }

  let importedContacts = run.importedContactCount ?? 0
  let importedMessages = run.importedMessageCount ?? 0
  let skipped = run.skippedCount ?? 0
  let failed = run.failedCount ?? 0
  let dialogsDone = 0
  let lastError: string | undefined

  try {
    await progress({
      attempts,
      currentStep: "syncing_dialogs",
      currentError: null,
    })

    for await (const { chat } of input.source.sync.iterOneToOneDialogs(500)) {
      if (aborted) {
        break
      }
      const sourceId = String(chat.id)
      const contactInput: IncomingContact = {
        sourceId,
        ...(chat.firstName ? { firstName: chat.firstName } : {}),
        ...(chat.lastName ? { lastName: chat.lastName } : {}),
        ...(chat.username ? { sourceUsername: chat.username } : {}),
        ...(chat.phoneNumber
          ? {
              phoneNumber: `+${chat.phoneNumber.replace(LEADING_PLUS_PATTERN, "")}`,
            }
          : {}),
      }

      const contactResult = await bulkImportContacts({
        inbox: scope.inbox,
        workspaceId: scope.workspaceId,
        contacts: [contactInput],
      })
      importedContacts += contactResult.importedContacts
      skipped += contactResult.skippedContacts
      const link = contactResult.contactInboxIds.get(sourceId)
      if (!link) {
        continue
      }

      const batch: TelegramPersonalMessagePayload[] = []
      for await (const msg of input.source.sync.iterChatHistory(chat.id, {
        limit: 500,
      })) {
        if (aborted) {
          break
        }
        if (msg.ts && msg.ts < scope.cutoff) {
          break
        }
        batch.push(msg)
      }

      if (batch.length > 0 && !aborted) {
        try {
          const historical = await toHistoricalMessages(
            scope,
            batch,
            input.source.sync.downloadFileBuffer,
          )
          const imported = await bulkImportMessages({
            workspaceId: scope.workspaceId,
            runId: scope.runId,
            contactInboxId: link.contactInboxId,
            contactId: link.contactId,
            conversationId: link.conversationId,
            messages: historical,
            idFactory: scope.idFactory,
          })
          importedMessages += imported.importedMessages
          skipped += imported.skippedMessages
          const aiMarkerMessageId = scope.aiReadsSyncedHistory
            ? null
            : imported.newestMessageId
          if (imported.newestMessageAt !== null || aiMarkerMessageId !== null) {
            const updates: CoexistActivityUpdate[] = [
              {
                contactInboxId: link.contactInboxId,
                contactId: link.contactId,
                conversationId: link.conversationId,
                newestMessageAt: imported.newestMessageAt,
                oldestMessageAt: imported.oldestMessageAt,
                newestIncomingMessageAt: imported.newestIncomingMessageAt,
                aiMarkerMessageId,
              },
            ]
            await applyCoexistActivityUpdates(updates, {
              workspaceId: scope.workspaceId,
            })
          }
        } catch (error) {
          failed += 1
          lastError = errorText(error)
          logger.error(
            { err: error, runId: scope.runId, sourceId },
            "Importing Telegram chat history failed",
          )
        }
      }

      dialogsDone += 1
      await progress({
        currentScan: dialogsDone,
        importedContactCount: importedContacts,
        importedMessageCount: importedMessages,
        skippedCount: skipped,
        failedCount: failed,
        currentError: lastError ?? null,
      })
      if (!aborted) {
        await sleep(DIALOG_PACE_MS)
      }
    }

    if (aborted && !turnedOff) {
      await coexistService.resetForRetry({
        runId: run.id,
        currentError: lostHold
          ? "Listener lease moved before sync finished"
          : (lastError ?? "Telegram history sync paused"),
        ...(lostHold ? { fields: { attempts: run.attempts ?? 0 } } : {}),
        expect,
      })
      return
    }
    if (!turnedOff) {
      if (failed > 0 && importedMessages + skipped > 0) {
        await coexistService.markPartial({
          runId: run.id,
          currentError: lastError,
          expect,
        })
      } else if (failed > 0) {
        await coexistService.markFailed({
          runId: run.id,
          currentError: lastError ?? "Telegram history sync failed",
          expect,
        })
      } else {
        await coexistService.markSucceeded({ runId: run.id, expect })
      }
    }
  } catch (error) {
    if (turnedOff) {
      return
    }
    const waitSeconds = extractFloodWaitSeconds(error)
    if (waitSeconds !== null && !lostHold) {
      const waitMs = Math.min(waitSeconds + 1, 120) * 1000
      logger.warn(
        { err: error, runId: run.id, waitSeconds },
        "Telegram history sync paused for FLOOD_WAIT; sleeping before retry handoff",
      )
      await sleep(waitMs)
    } else {
      logger.warn(
        { err: error, runId: run.id },
        "Telegram history sync stopped; it will be resumed",
      )
    }
    await coexistService.resetForRetry({
      runId: run.id,
      currentError: errorText(error),
      ...(lostHold || waitSeconds !== null
        ? { fields: { attempts: run.attempts ?? 0 } }
        : {}),
      expect,
    })
  } finally {
    clearInterval(holdCheck)
  }
}
