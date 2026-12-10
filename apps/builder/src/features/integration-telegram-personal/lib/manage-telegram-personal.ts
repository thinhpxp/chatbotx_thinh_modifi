import {
  channelGroupService,
  coexistService,
  contactInboxService,
  integrationTelegramPersonalService,
  messageService,
  type TelegramPersonalAccountWithStatus,
  type TelegramPersonalQrSession,
  telegramPersonalQrSessionStore,
  workspaceService,
} from "@chatbotx.io/business"
import { auditService } from "@chatbotx.io/business/audit"
import {
  ChatbotXException,
  notFoundException,
} from "@chatbotx.io/business/errors"
import type { UserModel } from "@chatbotx.io/database/types"
import {
  describeTelegramProxy,
  encryptTelegramProxy,
  parseTelegramMessageSourceId,
  readTelegramProxyUrl,
  type TelegramPersonalAuthValue,
  type TelegramProxySummary,
} from "@chatbotx.io/integration-telegram-personal"
import { ChannelError, ChannelErrorCategory } from "@chatbotx.io/sdk"
import {
  enqueueTelegramPersonalQrLogin,
  enqueueTelegramPersonalSyncContacts,
} from "@chatbotx.io/worker-config"
import { resolveConnectOwnerId } from "@/features/channel-connect/lib/resolve-connect-owner"
import { assertChannelCreatable } from "@/features/connections/lib/connect-flow"
import {
  parseTelegramButtons,
  toSafeTelegramHref,
} from "@/features/messages/lib/telegram-rich-content"
import { integrations } from "@/integration"
import { logger } from "@/lib/log"
import { assertApiNotRateLimited } from "@/lib/rate-limit/api-rate-limit"
import type {
  TelegramPersonalAccountResource,
  TelegramPersonalCallbackAnswerResource,
  TelegramPersonalFoundUserResource,
  TelegramPersonalHistorySyncResource,
  TelegramPersonalLiveGroupResource,
  TelegramPersonalProxyTestResource,
  TelegramPersonalQrLoginResource,
} from "../schema/resource"
import { runTelegramProxyTest } from "./telegram-proxy-tester"

type AccountRef = { workspaceId: string; id: string }

const HISTORY_CHANNEL = "telegramPersonal" as const

export const toTelegramPersonalRequestError = (error: unknown): unknown => {
  if (!(error instanceof ChannelError)) {
    return error
  }
  switch (error.category) {
    case ChannelErrorCategory.AUTH_FAILED:
      return new ChatbotXException(
        "Telegram no longer accepts this session. Scan a new QR code (telegramPersonal.startQrLogin).",
        "telegramPersonalSessionExpired",
        409,
      )
    case ChannelErrorCategory.RATE_LIMITED:
      return new ChatbotXException(
        "Telegram rate-limited this request. Wait a while before trying again.",
        "telegramPersonalRateLimited",
        429,
      )
    case ChannelErrorCategory.NETWORK_ERROR:
      return new ChatbotXException(
        "Could not reach Telegram. Try again shortly.",
        "telegramPersonalUnavailable",
        503,
      )
    default:
      return new ChatbotXException(
        `Telegram refused the request: ${error.message}`,
        "telegramPersonalRequestFailed",
        400,
      )
  }
}

const runTelegramCall = async <T>(call: () => Promise<T>): Promise<T> => {
  try {
    return await call()
  } catch (error) {
    throw toTelegramPersonalRequestError(error)
  }
}

const summarizeProxy = async (
  row: Pick<
    TelegramPersonalAccountWithStatus,
    "id" | "telegramUserId" | "proxy"
  >,
): Promise<TelegramProxySummary | null> => {
  if (!row.proxy) {
    return null
  }
  try {
    const url = await readTelegramProxyUrl({
      authType: "custom",
      telegramUserId: row.telegramUserId,
      proxy: row.proxy,
    } as TelegramPersonalAuthValue)
    return url ? describeTelegramProxy(url) : null
  } catch (error) {
    logger.warn(
      { err: error, accountId: row.id },
      "Could not read a Telegram personal channel's proxy",
    )
    return null
  }
}

const toAccountResource = async (
  row: TelegramPersonalAccountWithStatus,
): Promise<TelegramPersonalAccountResource> => {
  const { proxy: _encrypted, ...account } = row
  return { ...account, proxy: await summarizeProxy(row) }
}

export const toQrLoginResource = (
  session: TelegramPersonalQrSession,
): TelegramPersonalQrLoginResource => ({
  id: session.id,
  status: session.status,
  qrImage: session.qrImage,
  qrExpiresAt: session.qrExpiresAt,
  passwordHint: session.passwordHint,
  passwordAttempts: session.passwordAttempts,
  scannedName: session.scannedName,
  inboxId: session.inboxId,
  integrationId: session.integrationId,
  reconnected: session.reconnected,
  errorCode: session.errorCode,
})

const resolveActor = async (props: {
  workspaceId: string
  user: Pick<UserModel, "id" | "email"> | null
}): Promise<{ ownerId: string; actorUserId: string }> => {
  if (props.user) {
    const ownerId = await resolveConnectOwnerId({
      workspaceId: props.workspaceId,
      user: props.user,
    })
    return { ownerId, actorUserId: props.user.id }
  }
  const workspace = await workspaceService.findOrFail({
    where: { id: props.workspaceId },
  })
  return { ownerId: workspace.ownerId, actorUserId: workspace.ownerId }
}

export async function listTelegramPersonalAccounts(props: {
  workspaceId: string
}): Promise<TelegramPersonalAccountResource[]> {
  const rows = await integrationTelegramPersonalService.listWithStatus(props)
  return await Promise.all(rows.map(toAccountResource))
}

export async function getTelegramPersonalAccount(
  ref: AccountRef,
): Promise<TelegramPersonalAccountResource> {
  return await toAccountResource(
    await integrationTelegramPersonalService.getWithStatus(ref),
  )
}

export async function startTelegramPersonalQrLogin(props: {
  workspaceId: string
  user: Pick<UserModel, "id" | "email"> | null
  accountId?: string | null
}): Promise<TelegramPersonalQrLoginResource> {
  const { ownerId, actorUserId } = await resolveActor(props)
  await assertChannelCreatable(props.workspaceId, "telegramPersonal")
  const appCreds =
    await integrationTelegramPersonalService.resolveAppCredentials(ownerId)
  if (!appCreds) {
    throw new ChatbotXException(
      "Telegram Personal API ID / API Hash are not configured. Configure them in Platform Credentials first.",
      "telegramPersonalMissingCredential",
      412,
    )
  }
  if (props.accountId) {
    await integrationTelegramPersonalService.findById({
      workspaceId: props.workspaceId,
      id: props.accountId,
    })
  }
  const session = await telegramPersonalQrSessionStore.create({
    workspaceId: props.workspaceId,
    userId: actorUserId,
    accountId: props.accountId ?? null,
  })
  await enqueueTelegramPersonalQrLogin({
    sessionId: session.id,
    workspaceId: props.workspaceId,
  })
  return toQrLoginResource(session)
}

export async function getTelegramPersonalQrLogin(props: {
  workspaceId: string
  id: string
}): Promise<TelegramPersonalQrLoginResource> {
  const session = await telegramPersonalQrSessionStore.get(props)
  if (!session) {
    throw new ChatbotXException(
      "QR login not found or expired",
      "notFound",
      404,
    )
  }
  return toQrLoginResource(session)
}

export async function submitTelegramPersonalQrPassword(props: {
  workspaceId: string
  id: string
  password: string
}): Promise<TelegramPersonalQrLoginResource> {
  const updated = await telegramPersonalQrSessionStore.submitPassword(props)
  if (!updated) {
    throw new ChatbotXException(
      "QR login is not waiting for a 2FA password or has expired",
      "notFound",
      404,
    )
  }
  return toQrLoginResource(updated)
}

export async function cancelTelegramPersonalQrLogin(props: {
  workspaceId: string
  id: string
}): Promise<TelegramPersonalQrLoginResource> {
  const session = await telegramPersonalQrSessionStore.get(props)
  if (!session) {
    throw new ChatbotXException(
      "QR login not found or expired",
      "notFound",
      404,
    )
  }
  await telegramPersonalQrSessionStore.requestCancel(session.id)
  const updated = await telegramPersonalQrSessionStore.update(session.id, {
    status: "cancelled",
  })
  return toQrLoginResource(updated ?? session)
}

const loadAuth = async (ref: AccountRef) => {
  const row = await integrationTelegramPersonalService.findById(ref)
  return {
    auth: row.auth as TelegramPersonalAuthValue,
    telegramUserId: row.telegramUserId,
    inboxId: row.inboxId,
  }
}

const loadActiveAuth = async (
  ref: AccountRef,
): Promise<TelegramPersonalAuthValue> => {
  const row = await integrationTelegramPersonalService.findActiveById(ref)
  return row.auth as TelegramPersonalAuthValue
}

export async function reconnectTelegramPersonalAccount(ref: AccountRef) {
  const { auth, telegramUserId } = await loadAuth(ref)
  const verified = await runTelegramCall(() =>
    integrations.telegramPersonal.runAction("verifySession", { auth }),
  )
  if (verified.telegramUserId !== telegramUserId) {
    throw new ChatbotXException(
      "The stored session belongs to a different Telegram account. Scan a new QR code.",
      "telegramPersonalSessionExpired",
      409,
    )
  }
  await integrationTelegramPersonalService.reactivate(ref)
  await auditService.record({
    action: "connect",
    detail: `reconnected the Telegram personal account (#${ref.id})`,
  })
  return await getTelegramPersonalAccount(ref)
}

const PROXY_TEST_LIMIT = 10
const PROXY_TEST_WINDOW_SECONDS = 60

const assertProxyTestNotRateLimited = (
  workspaceId: string,
  resHeaders?: Headers,
): Promise<void> =>
  assertApiNotRateLimited({
    scope: "telegram-personal-proxy-test-rate-limit",
    key: workspaceId,
    limit: PROXY_TEST_LIMIT,
    windowSeconds: PROXY_TEST_WINDOW_SECONDS,
    resHeaders,
  })

export async function testTelegramPersonalProxy(props: {
  workspaceId: string
  proxyUrl: string
  resHeaders?: Headers
}): Promise<TelegramPersonalProxyTestResource> {
  await assertProxyTestNotRateLimited(props.workspaceId, props.resHeaders)
  const result = await runTelegramProxyTest(props.proxyUrl)
  return result.ok
    ? { ok: true, latencyMs: result.latencyMs, reason: null }
    : { ok: false, latencyMs: null, reason: result.reason }
}

const proxyFailedException = (reason: string) =>
  new ChatbotXException(
    `The proxy does not work (${reason}). Check it with telegramPersonal.testProxy.`,
    "telegramPersonalProxyFailed",
    400,
  )

export async function setTelegramPersonalProxy(
  props: AccountRef & { proxyUrl: string | null; resHeaders?: Headers },
): Promise<TelegramPersonalAccountResource> {
  const ref: AccountRef = { workspaceId: props.workspaceId, id: props.id }
  const row = await integrationTelegramPersonalService.findById(ref)
  if (props.proxyUrl === null) {
    await integrationTelegramPersonalService.setProxy({ ...ref, proxy: null })
    await auditService.record({
      action: "update",
      detail: `removed the proxy of the Telegram personal account (#${props.id})`,
    })
    return await getTelegramPersonalAccount(ref)
  }

  await assertProxyTestNotRateLimited(props.workspaceId, props.resHeaders)
  const testResult = await runTelegramProxyTest(props.proxyUrl)
  if (!testResult.ok) {
    throw proxyFailedException(testResult.reason)
  }

  const encryptedProxy = await encryptTelegramProxy(
    row.telegramUserId,
    props.proxyUrl,
  )
  await integrationTelegramPersonalService.setProxy({
    ...ref,
    proxy: encryptedProxy,
  })
  await auditService.record({
    action: "update",
    detail: `updated the proxy of the Telegram personal account (#${props.id})`,
  })
  return await getTelegramPersonalAccount(ref)
}

export async function updateTelegramPersonalSettings(
  props: AccountRef & {
    aiRepliesToBots?: boolean
    groupReceiveMode?: "all" | "allowlist" | "off"
    groupAiTriggerMode?: "mention_or_prefix" | "all" | "off"
    groupAiTriggerPrefixes?: string[]
  },
): Promise<TelegramPersonalAccountResource> {
  const updated = await integrationTelegramPersonalService.updateSettings({
    workspaceId: props.workspaceId,
    integrationId: props.id,
    aiRepliesToBots: props.aiRepliesToBots,
    groupReceiveMode: props.groupReceiveMode,
    groupAiTriggerMode: props.groupAiTriggerMode,
    groupAiTriggerPrefixes: props.groupAiTriggerPrefixes,
  })
  return await toAccountResource(updated)
}

export async function syncTelegramPersonalContactsNow(ref: AccountRef) {
  const row = await integrationTelegramPersonalService.findActiveById(ref)
  await enqueueTelegramPersonalSyncContacts({
    workspaceId: ref.workspaceId,
    inboxId: row.inboxId,
    integrationId: row.id,
    telegramUserId: row.telegramUserId,
  })
  return { queued: true }
}

export async function getTelegramPersonalHistorySync(
  ref: AccountRef,
): Promise<TelegramPersonalHistorySyncResource> {
  const scope = {
    workspaceId: ref.workspaceId,
    integrationId: ref.id,
    channel: HISTORY_CHANNEL,
  }
  const integration = await coexistService.findIntegrationForCoexist(scope)
  if (integration?.channel !== HISTORY_CHANNEL) {
    throw notFoundException("Telegram personal account not found")
  }
  const run = await coexistService.findLatestRun(scope)
  return {
    enabled: integration.coexistEnabled,
    aiReadsSyncedHistory: integration.coexistAiReadsSyncedHistory,
    run: run
      ? {
          id: run.id,
          status: run.status,
          currentStep: run.currentStep,
          totalScan: run.totalScan,
          currentScan: run.currentScan,
          importedContactCount: run.importedContactCount,
          importedMessageCount: run.importedMessageCount,
          skippedCount: run.skippedCount,
          failedCount: run.failedCount,
          currentError: run.currentError,
          startedAt: run.startedAt,
          finishedAt: run.finishedAt,
        }
      : null,
  }
}

export async function setTelegramPersonalHistorySync(
  props: AccountRef & { enabled: boolean; aiReadsSyncedHistory?: boolean },
): Promise<TelegramPersonalHistorySyncResource> {
  const scope = {
    workspaceId: props.workspaceId,
    integrationId: props.id,
    channel: HISTORY_CHANNEL,
  }
  const result = props.enabled
    ? await coexistService.enable({
        ...scope,
        triggerSource: "manual",
        aiReadsSyncedHistory: props.aiReadsSyncedHistory,
      })
    : await coexistService.disable(scope)
  if (!result.success) {
    throw notFoundException("Telegram personal account not found")
  }
  await auditService.record({
    action: "update",
    detail: `${props.enabled ? "started" : "stopped"} old message sync for the Telegram personal account (#${props.id})`,
  })
  return await getTelegramPersonalHistorySync(props)
}

export async function listTelegramPersonalLiveGroups(
  ref: AccountRef,
): Promise<TelegramPersonalLiveGroupResource[]> {
  const row = await integrationTelegramPersonalService.findActiveById(ref)
  const [liveGroups, localGroups] = await Promise.all([
    runTelegramCall(() =>
      integrations.telegramPersonal.runAction("listGroups", {
        auth: row.auth as TelegramPersonalAuthValue,
      }),
    ),
    channelGroupService.listGroups({
      workspaceId: ref.workspaceId,
      inboxId: row.inboxId,
      limit: 200,
    }),
  ])

  const localBySourceId = new Map(localGroups.map((g) => [g.sourceId, g]))
  return liveGroups.map((group) => {
    const local = localBySourceId.get(group.id)
    return {
      id: group.id,
      name: group.name,
      chatKind: group.chatKind,
      memberCount: group.memberCount,
      username: group.username ?? null,
      isForum: group.isForum,
      readOnly: group.readOnly,
      isAllowed: local?.isAllowed ?? row.groupReceiveMode !== "allowlist",
      aiTriggerMode: local?.aiTriggerMode ?? row.groupAiTriggerMode,
      aiTriggerPrefixes:
        local?.aiTriggerPrefixes ?? row.groupAiTriggerPrefixes ?? null,
      localGroupId: local?.id ?? null,
      conversationId: local?.conversationId ?? null,
    }
  })
}

export async function syncTelegramPersonalLiveGroups(
  ref: AccountRef,
): Promise<TelegramPersonalLiveGroupResource[]> {
  const row = await integrationTelegramPersonalService.findActiveById(ref)
  const liveGroups = await runTelegramCall(() =>
    integrations.telegramPersonal.runAction("listGroups", {
      auth: row.auth as TelegramPersonalAuthValue,
    }),
  )
  const existing = await channelGroupService.listGroups({
    workspaceId: ref.workspaceId,
    inboxId: row.inboxId,
    limit: 200,
  })
  const existingBySourceId = new Map(existing.map((g) => [g.sourceId, g]))
  const now = new Date()

  for (const live of liveGroups) {
    const prior = existingBySourceId.get(live.id)
    await channelGroupService.upsertGroupMetadata({
      workspaceId: ref.workspaceId,
      inboxId: row.inboxId,
      channel: "telegramPersonal",
      sourceId: live.id,
      name: live.name || prior?.name || live.id,
      avatar: live.avatar ?? null,
      memberCount: live.memberCount,
      isAllowed: prior?.isAllowed ?? row.groupReceiveMode !== "allowlist",
      lastSyncedAt: now,
      metadata: {
        ...(prior?.metadata ?? {}),
        chatKind: live.chatKind,
        accessHash: live.accessHash,
        username: live.username,
        isForum: live.isForum,
        readOnly: live.readOnly,
        creatorId: live.creatorId,
        adminIds: live.adminIds,
      },
    })
  }

  return await listTelegramPersonalLiveGroups(ref)
}

export async function findTelegramPersonalUser(
  props: AccountRef & { query: string },
): Promise<TelegramPersonalFoundUserResource | null> {
  const auth = await loadActiveAuth(props)
  return await runTelegramCall(() =>
    integrations.telegramPersonal.runAction("findUserByQuery", {
      auth,
      query: props.query,
    }),
  )
}

export async function pressTelegramPersonalCallbackButton(props: {
  workspaceId: string
  messageId: string
  createdAt: Date
  callbackData: string
}): Promise<TelegramPersonalCallbackAnswerResource> {
  const message = await messageService.findById({
    id: props.messageId,
    createdAt: props.createdAt,
    workspaceId: props.workspaceId,
  })
  if (!message) {
    throw notFoundException("Message not found")
  }
  const parsedSource = parseTelegramMessageSourceId(message.sourceId)
  if (!parsedSource) {
    throw new ChatbotXException(
      "This message is missing a Telegram source identifier.",
      "telegramPersonalInvalidMessage",
      400,
    )
  }
  const markup = parseTelegramButtons(message.contentAttributes)
  const matchedButton = markup?.rows
    .flat()
    .find(
      (btn) =>
        btn.kind === "callback" && btn.callbackData === props.callbackData,
    )
  if (!matchedButton) {
    throw new ChatbotXException(
      "Matching Telegram callback button not found on this message.",
      "telegramPersonalCallbackNotFound",
      404,
    )
  }

  const contactInbox = await contactInboxService.findByIdForWorkspace({
    id: message.contactInboxId,
    workspaceId: props.workspaceId,
  })
  if (!contactInbox) {
    throw notFoundException("Inbox not found")
  }
  const integrationRow =
    await integrationTelegramPersonalService.findByInboxIdForWorkspace({
      inboxId: contactInbox.inboxId,
      workspaceId: props.workspaceId,
    })
  if (!integrationRow) {
    throw new ChatbotXException(
      "Telegram personal account is not connected for this inbox.",
      "telegramPersonalUnavailable",
      409,
    )
  }

  const answer = await runTelegramCall(() =>
    integrations.telegramPersonal.runAction("pressCallbackButton", {
      auth: integrationRow.auth as TelegramPersonalAuthValue,
      threadId: parsedSource.threadId,
      msgId: parsedSource.msgId,
      callbackData: props.callbackData,
    }),
  )
  return {
    message: answer.message ?? null,
    alert: Boolean(answer.alert),
    url: answer.url ? toSafeTelegramHref(answer.url) : null,
  }
}

export async function disconnectTelegramPersonalAccount(
  ref: AccountRef,
): Promise<void> {
  const row = await integrationTelegramPersonalService.findById(ref)
  const workspace = await workspaceService.findOrFail({
    where: { id: ref.workspaceId },
  })
  await integrationTelegramPersonalService.disconnect({
    workspaceId: ref.workspaceId,
    id: row.id,
    ownerId: workspace.ownerId,
  })
  await auditService.record({
    action: "disconnect",
    detail: `disconnected the Telegram personal account (#${ref.id})`,
  })
}
