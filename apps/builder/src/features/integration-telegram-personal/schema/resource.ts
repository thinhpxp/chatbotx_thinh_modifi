import {
  telegramPersonalQrErrorCodes,
  telegramPersonalQrStatuses,
} from "@chatbotx.io/business"
import {
  connectionStatuses,
  groupAiTriggerModes,
  groupReceiveModes,
} from "@chatbotx.io/database/partials"
import { z } from "zod"

export const telegramPersonalProxySummaryResource = z.object({
  host: z.string(),
  port: z.number(),
  protocol: z.enum(["http", "https", "socks4", "socks5"]),
  hasAuth: z.boolean(),
})

export const telegramPersonalListenerErrorSchema = z.enum([
  "session_expired",
  "flood_wait",
  "proxy_unreachable",
  "connection_error",
])

export const telegramPersonalAccountResource = z.object({
  id: z.string(),
  inboxId: z.string(),
  telegramUserId: z.string(),
  name: z.string(),
  username: z.string().nullable(),
  avatar: z.string().nullable(),
  phoneNumber: z.string().nullable(),
  status: connectionStatuses,
  lastError: telegramPersonalListenerErrorSchema.nullable(),
  lastConnectedAt: z.date().nullable(),
  createdAt: z.date(),
  aiRepliesToBots: z.boolean(),
  groupReceiveMode: groupReceiveModes,
  groupAiTriggerMode: groupAiTriggerModes,
  groupAiTriggerPrefixes: z.array(z.string()),
  proxy: telegramPersonalProxySummaryResource.nullable(),
})
export type TelegramPersonalAccountResource = z.infer<
  typeof telegramPersonalAccountResource
>

export const telegramPersonalQrLoginResource = z.object({
  id: z.string(),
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
})
export type TelegramPersonalQrLoginResource = z.infer<
  typeof telegramPersonalQrLoginResource
>

export const telegramPersonalProxyTestResource = z.object({
  ok: z.boolean(),
  latencyMs: z.number().nullable(),
  reason: z.string().nullable(),
})
export type TelegramPersonalProxyTestResource = z.infer<
  typeof telegramPersonalProxyTestResource
>

export const telegramPersonalHistorySyncResource = z.object({
  enabled: z.boolean(),
  aiReadsSyncedHistory: z.boolean(),
  run: z
    .object({
      id: z.string(),
      status: z.enum([
        "init",
        "waiting",
        "running",
        "succeeded",
        "failed",
        "partial",
      ]),
      currentStep: z.string().nullable(),
      totalScan: z.number().nullable(),
      currentScan: z.number().nullable(),
      importedContactCount: z.number(),
      importedMessageCount: z.number(),
      skippedCount: z.number(),
      failedCount: z.number(),
      currentError: z.string().nullable(),
      startedAt: z.date().nullable(),
      finishedAt: z.date().nullable(),
    })
    .nullable(),
})
export type TelegramPersonalHistorySyncResource = z.infer<
  typeof telegramPersonalHistorySyncResource
>

export const telegramPersonalLiveGroupResource = z.object({
  id: z.string(),
  name: z.string(),
  chatKind: z.enum(["group", "supergroup", "channel"]),
  memberCount: z.number(),
  username: z.string().nullable(),
  isForum: z.boolean(),
  readOnly: z.boolean(),
  isAllowed: z.boolean(),
  aiTriggerMode: groupAiTriggerModes,
  aiTriggerPrefixes: z.array(z.string()).nullable(),
  localGroupId: z.string().nullable(),
  conversationId: z.string().nullable(),
})
export type TelegramPersonalLiveGroupResource = z.infer<
  typeof telegramPersonalLiveGroupResource
>

export const telegramPersonalFoundUserResource = z.object({
  sourceId: z.string(),
  displayName: z.string(),
  username: z.string().nullable(),
  phoneNumber: z.string().nullable(),
})
export type TelegramPersonalFoundUserResource = z.infer<
  typeof telegramPersonalFoundUserResource
>

export const telegramPersonalCallbackAnswerResource = z.object({
  message: z.string().nullable(),
  alert: z.boolean(),
  url: z.string().nullable(),
})
export type TelegramPersonalCallbackAnswerResource = z.infer<
  typeof telegramPersonalCallbackAnswerResource
>
