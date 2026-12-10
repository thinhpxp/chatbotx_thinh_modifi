import type { EncryptedData } from "@chatbotx.io/encryption"
import type { BaseConfig } from "@chatbotx.io/sdk"
import { z } from "zod"

/**
 * Shape of an encrypted blob, declared here instead of value-importing
 * `@chatbotx.io/encryption` so registry/Edge paths only see pure Zod types.
 */
const storedBlobSchema = z.object({
  v: z.literal(1),
  kid: z.string().optional(),
  iv: z.string().min(1),
  text: z.string().min(1),
  tag: z.string().min(1),
  aad: z.string().optional(),
}) satisfies z.ZodType<EncryptedData>

/**
 * Stored auth for a personal Telegram account (MTProto session). Both `session`
 * and optional `proxy` are encrypted AES-GCM blobs bound to `telegramUserId`.
 */
export const telegramPersonalAuthSchema = z.object({
  authType: z.literal("custom"),
  telegramUserId: z.string().trim().min(1),
  session: storedBlobSchema,
  proxy: storedBlobSchema.optional(),
})
export type TelegramPersonalAuthValue = z.infer<
  typeof telegramPersonalAuthSchema
>

/** Decrypted MTProto session stored inside `auth.session`. */
export const telegramPersonalSessionSchema = z.object({
  stringSession: z.string().min(1),
  apiId: z.number().int().positive(),
  apiHash: z.string().trim().min(1),
})
export type TelegramPersonalSession = z.infer<
  typeof telegramPersonalSessionSchema
>

export type TelegramPersonalConfig = BaseConfig & {
  telegramUserId: string
  username?: string | null
}

export const telegramMentionSchema = z.object({
  uid: z.string().min(1),
  username: z.string().nullish(),
  pos: z.number().int().nonnegative(),
  len: z.number().int().nonnegative(),
})
export type TelegramMentionPayload = z.infer<typeof telegramMentionSchema>

export const telegramPersonalChatKinds = z.enum([
  "dm",
  "bot",
  "group",
  "supergroup",
  "channel",
])
export type TelegramPersonalChatKind = z.infer<typeof telegramPersonalChatKinds>

export const telegramPersonalMediaKinds = z.enum([
  "photo",
  "gif",
  "video",
  "voice",
  "audio",
  "file",
  "sticker",
])
export type TelegramPersonalMediaKind = z.infer<
  typeof telegramPersonalMediaKinds
>

export const telegramPersonalMediaSchema = z.object({
  kind: telegramPersonalMediaKinds,
  stickerFormat: z.enum(["webp", "webm", "tgs"]).optional(),
  fileId: z.string().optional(),
  mimeType: z.string().optional(),
  fileName: z.string().optional(),
  size: z.number().int().nonnegative().optional(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  hasThumb: z.boolean().optional(),
})
export type TelegramPersonalMediaPayload = z.infer<
  typeof telegramPersonalMediaSchema
>

export const telegramPersonalLocationSchema = z.object({
  latitude: z.number(),
  longitude: z.number(),
  label: z.string().nullish(),
})
export type TelegramPersonalLocationPayload = z.infer<
  typeof telegramPersonalLocationSchema
>

export const telegramPersonalContactCardSchema = z.object({
  firstName: z.string(),
  lastName: z.string().nullish(),
  phoneNumber: z.string(),
  userId: z.string().nullish(),
})
export type TelegramPersonalContactCardPayload = z.infer<
  typeof telegramPersonalContactCardSchema
>

export const telegramPersonalMsgKinds = z.enum([
  "text",
  "photo",
  "gif",
  "video",
  "voice",
  "audio",
  "file",
  "sticker",
  "location",
  "contact",
  "unsupported",
])
export type TelegramPersonalMsgKind = z.infer<typeof telegramPersonalMsgKinds>

export const telegramMessageEntityKinds = z.enum([
  "text_link",
  "url",
  "email",
  "phone_number",
  "bold",
  "italic",
  "underline",
  "strikethrough",
  "spoiler",
  "code",
  "pre",
  "blockquote",
  "bot_command",
  "hashtag",
  "cashtag",
  "mention",
  "text_mention",
])
export type TelegramMessageEntityKind = z.infer<
  typeof telegramMessageEntityKinds
>

export const telegramMessageEntitySchema = z.object({
  kind: telegramMessageEntityKinds,
  offset: z.number().int().nonnegative(),
  length: z.number().int().positive(),
  url: z.string().optional(),
  userId: z.string().optional(),
  language: z.string().optional(),
  collapsible: z.boolean().optional(),
})
export type TelegramMessageEntityPayload = z.infer<
  typeof telegramMessageEntitySchema
>

export const telegramQuoteSchema = z.object({
  msgId: z.string().min(1),
  senderId: z.string().nullish(),
  senderName: z.string().nullish(),
  text: z.string().nullish(),
  entities: z.array(telegramMessageEntitySchema).optional(),
  mediaKind: telegramPersonalMediaKinds.nullish(),
  isQuote: z.boolean().optional(),
})
export type TelegramQuotePayload = z.infer<typeof telegramQuoteSchema>

export const telegramButtonKinds = z.enum([
  "url",
  "webview",
  "url_auth",
  "callback",
  "copy",
  "switch_inline",
  "game",
  "pay",
  "disabled",
  "reply_text",
  "reply_request",
])
export type TelegramButtonKind = z.infer<typeof telegramButtonKinds>

export const telegramButtonVariants = z.enum(["primary", "danger", "success"])
export type TelegramButtonVariant = z.infer<typeof telegramButtonVariants>

export const telegramButtonSchema = z.object({
  text: z.string().min(1),
  kind: telegramButtonKinds,
  url: z.string().optional(),
  callbackData: z.string().optional(),
  copyText: z.string().optional(),
  query: z.string().optional(),
  requiresPassword: z.boolean().optional(),
  variant: telegramButtonVariants.optional(),
})
export type TelegramButtonPayload = z.infer<typeof telegramButtonSchema>

export const telegramMarkupSchema = z.object({
  markupType: z.enum(["inline", "reply"]),
  rows: z.array(z.array(telegramButtonSchema).min(1)),
})
export type TelegramMarkupPayload = z.infer<typeof telegramMarkupSchema>

export const telegramViaBotSchema = z.object({
  id: z.string().min(1),
  displayName: z.string().min(1),
  username: z.string().nullish(),
})
export type TelegramViaBotPayload = z.infer<typeof telegramViaBotSchema>

/**
 * Normalized job payload emitted by the Telegram MTProto listener (or history
 * sync) and consumed by `receiveMessage` on the BullMQ worker.
 */
export const telegramPersonalMessagePayloadSchema = z.object({
  kind: z.literal("message"),
  threadType: z.enum(["user", "group"]),
  peerType: z.enum(["user", "chat", "channel"]),
  chatKind: telegramPersonalChatKinds,
  /** Marked peer id (positive uid for users, `-chatId` for groups, `-100channelId` for supergroups/channels). */
  threadId: z.string().min(1),
  accessHash: z.string().nullish(),
  chatTitle: z.string().nullish(),
  /** Numeric Telegram message id within `threadId`. */
  msgId: z.string().min(1),
  senderId: z.string().min(1).nullish(),
  senderAccessHash: z.string().nullish(),
  senderIsBot: z.boolean().optional(),
  viaBot: telegramViaBotSchema.nullish(),
  fromSelf: z.boolean(),
  senderName: z.string().nullish(),
  senderUsername: z.string().nullish(),
  /** Epoch milliseconds. */
  ts: z.number().int().nonnegative().nullish(),
  /** Epoch milliseconds of the latest message edit, if edited. */
  editTs: z.number().int().nonnegative().nullish(),
  msgKind: telegramPersonalMsgKinds,
  text: z.string().nullish(),
  mentions: z.array(telegramMentionSchema).optional(),
  entities: z.array(telegramMessageEntitySchema).optional(),
  buttons: telegramMarkupSchema.nullish(),
  quote: telegramQuoteSchema.nullish(),
  media: telegramPersonalMediaSchema.nullish(),
  location: telegramPersonalLocationSchema.nullish(),
  contactCard: telegramPersonalContactCardSchema.nullish(),
  groupedId: z.string().nullish(),
  readOnly: z.boolean().optional(),
})
export type TelegramPersonalMessagePayload = z.infer<
  typeof telegramPersonalMessagePayloadSchema
>

export const telegramGroupEventTypes = z.enum([
  "join",
  "leave",
  "remove_member",
  "update",
  "update_avatar",
])
export type TelegramGroupEventTypeName = z.infer<typeof telegramGroupEventTypes>

export const telegramPersonalGroupEventPayloadSchema = z.object({
  kind: z.literal("groupEvent"),
  groupId: z.string().min(1),
  accessHash: z.string().nullish(),
  chatKind: z.enum(["group", "supergroup", "channel"]),
  eventType: telegramGroupEventTypes,
  actorId: z.string().nullish(),
  groupName: z.string().nullish(),
  ts: z.number().int().nonnegative().nullish(),
  updateMembers: z
    .array(
      z.object({
        uid: z.string().min(1),
        displayName: z.string(),
        username: z.string().nullish(),
      }),
    )
    .optional(),
})
export type TelegramPersonalGroupEventPayload = z.infer<
  typeof telegramPersonalGroupEventPayloadSchema
>

export type TelegramPersonalGroupInfo = {
  id: string
  name: string
  avatar: string | null
  memberCount: number
  chatKind: "group" | "supergroup" | "channel"
  accessHash: string | null
  username: string | null
  isForum: boolean
  readOnly: boolean
  creatorId: string | null
  adminIds: string[]
}

export type TelegramPersonalGroupMemberInfo = {
  uid: string
  displayName: string
  username: string | null
  avatar: string | null
  role: "owner" | "admin" | "member"
}

export type TelegramPersonalSyncedContact = {
  sourceId: string
  accessHash: string | null
  firstName: string | null
  lastName: string | null
  username: string | null
  phoneNumber: string | null
  isBot: boolean
}

export type TelegramPersonalFoundUser = {
  sourceId: string
  displayName: string
  username: string | null
  phoneNumber: string | null
}

export type TelegramCallbackAnswer = {
  message: string | null
  alert: boolean
  url: string | null
}

export type TelegramPersonalActions = {
  verifySession: (input: { auth: TelegramPersonalAuthValue }) => Promise<{
    telegramUserId: string
    displayName: string
    username: string | null
    avatar: string | null
    phoneNumber: string | null
  }>
  listGroups: (input: {
    auth: TelegramPersonalAuthValue
  }) => Promise<TelegramPersonalGroupInfo[]>
  getGroupDetails: (input: {
    auth: TelegramPersonalAuthValue
    groupId: string
    memberLimit?: number
  }) => Promise<{
    group: TelegramPersonalGroupInfo | null
    members: TelegramPersonalGroupMemberInfo[]
  }>
  syncContacts: (input: {
    auth: TelegramPersonalAuthValue
  }) => Promise<TelegramPersonalSyncedContact[]>
  findUserByQuery: (input: {
    auth: TelegramPersonalAuthValue
    query: string
  }) => Promise<TelegramPersonalFoundUser | null>
  pressCallbackButton: (input: {
    auth: TelegramPersonalAuthValue
    threadId: string
    msgId: string
    callbackData: string
  }) => Promise<TelegramCallbackAnswer>
}
