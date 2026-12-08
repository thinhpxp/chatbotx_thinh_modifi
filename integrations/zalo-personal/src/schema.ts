import type { EncryptedData } from "@chatbotx.io/encryption"
import type { BaseConfig } from "@chatbotx.io/sdk"
import { z } from "zod"

/**
 * The encrypted blob's shape, declared here rather than imported as a value:
 * this module loads with every integration registry, and a value import would
 * tie that load to `@chatbotx.io/encryption`. Pinned to `EncryptedData` below.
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
 * The stored auth of a personal Zalo account. The Zalo Web session (cookies,
 * device id, user agent) grants full access to the person's Zalo, so it is
 * never stored in clear: `session` is an AES-GCM blob bound to the account id
 * (see `lib/session.ts`). `zaloUserId` is the account's own Zalo uid.
 * `proxy`, when set, is the channel's own forward proxy URL, encrypted the
 * same way (see `lib/proxy.ts`): every Zalo call of the account goes through
 * it. It lives here, not in a column, so every path that hands a channel its
 * auth (sends, flow steps, the listener, verification) carries it along.
 */
export const zaloPersonalAuthSchema = z.object({
  authType: z.literal("custom"),
  zaloUserId: z.string().trim().min(1),
  session: storedBlobSchema,
  proxy: storedBlobSchema.optional(),
})
export type ZaloPersonalAuthValue = z.infer<typeof zaloPersonalAuthSchema>

/** The decrypted Zalo Web session, exactly what `zca-js` needs to log in. */
export const zaloPersonalSessionSchema = z.object({
  // Serialized tough-cookie entries; their shape belongs to the library.
  cookie: z.array(z.record(z.string(), z.unknown())).min(1),
  imei: z.string().trim().min(1),
  userAgent: z.string().trim().min(1),
  language: z.string().trim().min(1).optional(),
})
export type ZaloPersonalSession = z.infer<typeof zaloPersonalSessionSchema>

export type ZaloPersonalConfig = BaseConfig & { zaloUserId: string }

export const zaloMentionSchema = z.object({
  uid: z.string().min(1),
  pos: z.number().int().nonnegative(),
  len: z.number().int().nonnegative(),
  type: z.union([z.literal(0), z.literal(1)]).optional(),
})
export type ZaloMentionPayload = z.infer<typeof zaloMentionSchema>

export const zaloQuoteSchema = z.object({
  msgId: z.string().min(1),
  cliMsgId: z.string().nullish(),
  senderId: z.string().nullish(),
  senderName: z.string().nullish(),
  text: z.string().nullish(),
})
export type ZaloQuotePayload = z.infer<typeof zaloQuoteSchema>

/**
 * What the worker's listener puts on an `incomingMessage` job: a trimmed,
 * JSON-safe copy of one 1:1 or group Zalo message. For 1:1, `threadId` is the
 * contact's uid. For group chats, `threadId` is the group id and `senderId` is
 * the member who sent it (`ownUserId` when `fromSelf`).
 */
export const zaloPersonalMessagePayloadSchema = z.object({
  kind: z.literal("message"),
  threadType: z.enum(["user", "group"]).optional(),
  msgId: z.string().min(1),
  cliMsgId: z.string().nullish(),
  threadId: z.string().min(1),
  senderId: z.string().min(1).nullish(),
  fromSelf: z.boolean(),
  senderName: z.string().nullish(),
  /** Epoch milliseconds, as Zalo reports them. */
  ts: z.number().int().nonnegative().nullish(),
  msgType: z.string(),
  content: z.union([z.string(), z.record(z.string(), z.unknown())]).nullish(),
  mentions: z.array(zaloMentionSchema).optional(),
  quote: zaloQuoteSchema.nullish(),
})
export type ZaloPersonalMessagePayload = z.infer<
  typeof zaloPersonalMessagePayloadSchema
>

export const zaloGroupEventTypes = z.enum([
  "join",
  "leave",
  "remove_member",
  "block_member",
  "add_admin",
  "remove_admin",
  "update",
  "update_avatar",
])
export type ZaloGroupEventTypeName = z.infer<typeof zaloGroupEventTypes>

export const zaloPersonalGroupEventPayloadSchema = z.object({
  kind: z.literal("groupEvent"),
  groupId: z.string().min(1),
  eventType: zaloGroupEventTypes,
  actorId: z.string().nullish(),
  groupName: z.string().nullish(),
  avatar: z.string().nullish(),
  ts: z.number().int().nonnegative().nullish(),
  updateMembers: z
    .array(
      z.object({
        uid: z.string().min(1),
        displayName: z.string(),
        avatar: z.string().nullish(),
      }),
    )
    .optional(),
})
export type ZaloPersonalGroupEventPayload = z.infer<
  typeof zaloPersonalGroupEventPayloadSchema
>

/** A Zalo user found by phone number. */
export type ZaloPersonalFoundUser = {
  uid: string
  displayName: string
  zaloName: string | null
  avatar: string | null
}

/** Basic Zalo group info returned by `getGroupInfo`. */
export type ZaloPersonalGroupInfo = {
  groupId: string
  name: string
  avatar: string | null
  memberCount: number
  creatorId: string | null
  adminIds: string[]
  memberIds: string[]
}

/** A Zalo group member profile returned by `getGroupMembersInfo`. */
export type ZaloPersonalGroupMemberInfo = {
  uid: string
  displayName: string
  zaloName: string | null
  avatar: string | null
}

export type ZaloPersonalActions = {
  /** Looks a phone number up on Zalo; `null` when no account uses it. */
  findUserByPhone: (props: {
    auth: ZaloPersonalAuthValue
    phoneNumber: string
  }) => Promise<ZaloPersonalFoundUser | null>
  /** Sends a friend request with the required greeting. */
  sendFriendRequest: (props: {
    auth: ZaloPersonalAuthValue
    userId: string
    message: string
  }) => Promise<void>
  /** Logs in with the stored session and returns the account's own profile. */
  verifySession: (props: { auth: ZaloPersonalAuthValue }) => Promise<{
    zaloUserId: string
    displayName: string
    avatar: string | null
    phoneNumber: string | null
  }>
  /** Lists all joined groups with basic metadata (name, avatar, memberCount). */
  listGroups: (props: {
    auth: ZaloPersonalAuthValue
  }) => Promise<ZaloPersonalGroupInfo[]>
  /** Reads a group's info and optional member profiles. */
  getGroupDetails: (props: {
    auth: ZaloPersonalAuthValue
    groupId: string
    memberIds?: string[]
  }) => Promise<{
    group: ZaloPersonalGroupInfo | null
    members: ZaloPersonalGroupMemberInfo[]
  }>
}
