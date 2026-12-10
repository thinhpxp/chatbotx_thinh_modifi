import {
  groupAiTriggerModes,
  groupReceiveModes,
} from "@chatbotx.io/database/partials"
import { parseTelegramProxyUrl } from "@chatbotx.io/integration-telegram-personal"
import { z } from "zod"

export const telegramPersonalAccountIdRequest = z.object({
  workspaceId: z.string().min(1),
  id: z.string().min(1).describe("Telegram personal account (integration) id."),
})

export const telegramPersonalStartQrLoginRequest = z.object({
  workspaceId: z.string().min(1),
  accountId: z
    .string()
    .min(1)
    .nullish()
    .describe(
      "Optional existing account id to re-authenticate through its saved proxy.",
    ),
})

export const telegramPersonalQrLoginIdRequest = z.object({
  workspaceId: z.string().min(1),
  id: z
    .string()
    .min(1)
    .describe(
      "QR login session id returned by `telegramPersonal.startQrLogin`.",
    ),
})

export const telegramPersonalSubmitPasswordRequest = z.object({
  workspaceId: z.string().min(1),
  id: z
    .string()
    .min(1)
    .describe("QR login session id currently in `password_required` status."),
  password: z
    .string()
    .min(1)
    .max(256)
    .describe(
      "Telegram Two-Step Verification cloud password for this account.",
    ),
})

const validProxyUrl = z
  .string()
  .trim()
  .min(1)
  .max(512)
  .superRefine((value, ctx) => {
    try {
      parseTelegramProxyUrl(value)
    } catch (error) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: error instanceof Error ? error.message : "Invalid proxy URL",
      })
    }
  })

export const telegramPersonalTestProxyRequest = z.object({
  workspaceId: z.string().min(1),
  proxyUrl: validProxyUrl.describe(
    "Proxy URL to test (`socks5://`, `socks4://`, `http://`, or `https://`).",
  ),
})

export const telegramPersonalSetProxyRequest = z.object({
  workspaceId: z.string().min(1),
  id: z.string().min(1).describe("Telegram personal account id."),
  proxyUrl: validProxyUrl
    .nullable()
    .describe("Proxy URL to attach, or `null` to clear the existing proxy."),
})

export const telegramPersonalSetHistorySyncRequest = z.object({
  workspaceId: z.string().min(1),
  id: z.string().min(1).describe("Telegram personal account id."),
  enabled: z
    .boolean()
    .describe(
      "Set `true` to start a 90-day 1:1 history import, or `false` to stop an active run.",
    ),
  aiReadsSyncedHistory: z
    .boolean()
    .optional()
    .describe(
      "Whether AI agents may read historically imported messages (`false` by default).",
    ),
})

export const telegramPersonalUpdateSettingsRequest = z.object({
  workspaceId: z.string().min(1),
  id: z.string().min(1).describe("Telegram personal account id."),
  aiRepliesToBots: z
    .boolean()
    .optional()
    .describe(
      "Allow AI auto-replies to bot and service accounts (`false` by default).",
    ),
  groupReceiveMode: groupReceiveModes
    .optional()
    .describe(
      "How group messages enter the workspace: `all`, `allowlist`, or `off`.",
    ),
  groupAiTriggerMode: groupAiTriggerModes
    .optional()
    .describe(
      "Default AI trigger rule in groups: `mention_or_prefix`, `all`, or `off`.",
    ),
  groupAiTriggerPrefixes: z
    .array(z.string().trim().min(1).max(20))
    .max(10)
    .optional()
    .describe("Optional command prefixes that trigger AI replies in groups."),
})

export const telegramPersonalFindUserRequest = z.object({
  workspaceId: z.string().min(1),
  id: z.string().min(1).describe("Telegram personal account id."),
  query: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .describe(
      "Username (`@handle`), numeric Telegram user id, or E.164 phone number.",
    ),
})

export const telegramPersonalPressCallbackRequest = z.object({
  workspaceId: z.string().min(1),
  messageId: z
    .string()
    .min(1)
    .describe("Stored inbox message id containing the Telegram inline button."),
  createdAt: z.coerce
    .date()
    .describe("Message `createdAt` timestamp (ISO 8601) for shard lookup."),
  callbackData: z
    .string()
    .min(1)
    .max(512)
    .describe(
      "Base64url `callbackData` token from `message.contentAttributes.telegramButtons`.",
    ),
})
