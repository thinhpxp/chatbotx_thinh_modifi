import {
  coexistService,
  integrationTelegramPersonalService,
  withBlockedOwnerGuard,
} from "@chatbotx.io/business"
import {
  buildTelegramEditContentAttributesPatch,
  buildTelegramGroupSourceId,
  buildTelegramMessageSourceId,
  isTelegramPersonalSessionError,
} from "@chatbotx.io/integration-telegram-personal"
import { testTelegramAccountProxy } from "@chatbotx.io/integration-telegram-personal/proxy-check"
import { startTelegramListener } from "@chatbotx.io/integration-telegram-personal/runtime"
import { distributedStore } from "@chatbotx.io/redis"
import { createId } from "@chatbotx.io/utils"
import { channelTypes } from "@chatbotx.io/utils/channel"
import {
  enqueueIntegrationJob,
  enqueueTelegramPersonalGroupEvent,
  IntegrationJobAction,
} from "@chatbotx.io/worker-config"
import { normalizeError } from "universal-error-normalizer"
import { env } from "../env"
import { logger } from "../lib/logger"
import { runJobWithAuditContext } from "../lib/run-job-with-audit-context"
import { onShutdown } from "../lib/shutdown"
import { createTelegramGroupIngressGate } from "./group-gate"
import { runTelegramPersonalHistorySync } from "./history-sync"
import { TelegramPersonalListenerSupervisor } from "./listener-supervisor"
import { abortActiveTelegramQrLogins } from "./qr-login"

const SWEEP_INTERVAL_MS = 20_000

const messageJobId = (
  telegramUserId: string,
  threadId: string,
  msgId: string,
): string => `tgp-${telegramUserId}-${threadId}-${msgId}`.replaceAll(":", "-")

const toLogData = (data: Record<string, unknown>) => {
  const { err, ...rest } = data
  return err === undefined ? rest : { ...rest, err: normalizeError(err) }
}

const startListenerSupervisor = () => {
  if (
    !env.TELEGRAM_PERSONAL_LISTENER_ENABLED ||
    env.TELEGRAM_PERSONAL_MAX_LISTENERS === 0
  ) {
    logger.info("Telegram personal listener disabled in this process")
    return
  }

  const groupIngressGate = createTelegramGroupIngressGate()

  const supervisor = new TelegramPersonalListenerSupervisor({
    owner: `telegram-listener-${createId()}`,
    capacity: env.TELEGRAM_PERSONAL_MAX_LISTENERS,
    listTargets: () =>
      integrationTelegramPersonalService.listListenTargets({ limit: 50_000 }),
    lease: {
      claim: (key, owner, ttl) => distributedStore.claimKey(key, owner, ttl),
      renew: (key, owner, ttl) =>
        distributedStore.renewKeyIfOwner(key, owner, ttl),
      release: (key, owner) => distributedStore.releaseKeyIfOwner(key, owner),
      ownerOf: (key) => distributedStore.getKeyOwner(key),
    },
    startListener: (auth, handlers) =>
      startTelegramListener(
        auth as Parameters<typeof startTelegramListener>[0],
        handlers,
      ),
    isSessionError: isTelegramPersonalSessionError,
    checkProxy: (auth) =>
      testTelegramAccountProxy(
        auth as Parameters<typeof testTelegramAccountProxy>[0],
      ),
    enqueueMessage: async (target, payload) => {
      if (
        payload.threadType === "group" &&
        !(await groupIngressGate.shouldAcceptGroup(target, payload.threadId))
      ) {
        return
      }
      const data = {
        integrationType: "telegramPersonal",
        integrationIdentifier: target.telegramUserId,
        payload,
      }
      await enqueueIntegrationJob(
        payload.fromSelf
          ? { type: IntegrationJobAction.incomingMessageEcho, data }
          : { type: IntegrationJobAction.incomingMessage, data },
        {
          jobId: messageJobId(
            target.telegramUserId,
            payload.threadId,
            payload.msgId,
          ),
        },
      )
    },
    enqueueEditMessage: async (target, payload) => {
      if (
        payload.threadType === "group" &&
        !(await groupIngressGate.shouldAcceptGroup(target, payload.threadId))
      ) {
        return
      }
      const threadSourceId =
        payload.threadType === "group"
          ? buildTelegramGroupSourceId(payload.threadId)
          : payload.threadId
      const sourceId = buildTelegramMessageSourceId(
        threadSourceId,
        payload.msgId,
      )
      const editStamp = payload.editTs ?? Date.now()
      await enqueueIntegrationJob(
        {
          type: IntegrationJobAction.updateIncomingMessage,
          data: {
            integrationType: "telegramPersonal",
            integrationIdentifier: target.telegramUserId,
            messageId: sourceId,
            newText: payload.text ?? "",
            contentAttributesPatch:
              buildTelegramEditContentAttributesPatch(payload),
            retryIfMissing: true,
          },
        },
        {
          jobId: `${messageJobId(target.telegramUserId, payload.threadId, payload.msgId)}-edit-${editStamp}`,
        },
      )
    },
    enqueueGroupEvent: async (target, event) => {
      if (!(await groupIngressGate.shouldAcceptGroup(target, event.groupId))) {
        return
      }
      await enqueueTelegramPersonalGroupEvent({
        workspaceId: target.workspaceId,
        inboxId: target.inboxId,
        integrationId: target.id,
        telegramUserId: target.telegramUserId,
        event,
      })
    },
    history: {
      listRuns: (integrationIds) =>
        coexistService.findClaimableRunsForIntegrations({
          channel: channelTypes.enum.telegramPersonal,
          integrationIds,
        }),
      sync: async ({ runId, target, handle, isHeld }) => {
        await withBlockedOwnerGuard(target.workspaceId, () =>
          runJobWithAuditContext(
            {
              workspaceId: target.workspaceId,
              source: "telegramPersonal:historySync",
            },
            () =>
              runTelegramPersonalHistorySync({
                runId,
                target,
                source: handle,
                isHeld,
              }),
          ),
        )
      },
    },
    markListening: (target) =>
      integrationTelegramPersonalService.markListening({
        id: target.id,
        workspaceId: target.workspaceId,
      }),
    markStopped: (target, error) =>
      integrationTelegramPersonalService.markListenerStopped({
        id: target.id,
        workspaceId: target.workspaceId,
        error,
      }),
    log: {
      info: (data, message) => logger.info(toLogData(data), message),
      warn: (data, message) => logger.warn(toLogData(data), message),
      error: (data, message) => logger.error(toLogData(data), message),
    },
  })

  const tick = () => {
    supervisor.sweep().catch((error: unknown) => {
      logger.error(
        { err: normalizeError(error) },
        "Telegram personal listener sweep failed",
      )
    })
  }
  const timer = setInterval(tick, SWEEP_INTERVAL_MS)
  tick()
  onShutdown("telegram-personal-listeners", async () => {
    clearInterval(timer)
    await supervisor.stop()
  })
}

export function startTelegramPersonal() {
  onShutdown("telegram-personal-qr-logins", abortActiveTelegramQrLogins)
  startListenerSupervisor()
}
