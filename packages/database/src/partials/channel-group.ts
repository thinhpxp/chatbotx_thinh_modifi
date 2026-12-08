import z from "zod"

export const channelGroupMemberRoles = z.enum(["owner", "admin", "member"])
export type ChannelGroupMemberRole = z.infer<typeof channelGroupMemberRoles>

export const groupReceiveModes = z.enum(["all", "allowlist", "off"])
export type GroupReceiveMode = z.infer<typeof groupReceiveModes>

export const groupAiTriggerModes = z.enum([
  "mention_or_prefix",
  "all",
  "off",
])
export type GroupAiTriggerMode = z.infer<typeof groupAiTriggerModes>

export const DEFAULT_GROUP_AI_TRIGGER_PREFIXES = [
  "/ai",
  "/bot",
  "!bot",
] as const

export type GroupMessageSenderMeta = {
  memberId: string
  externalUserId: string
  displayName: string
  avatar: string | null
  linkedContactId: string | null
}

export type GroupMessageMention = {
  uid: string
  pos: number
  len: number
  type?: 0 | 1
  displayName?: string
}

export type GroupMessageQuote = {
  msgId: string
  cliMsgId?: string | null
  senderId?: string | null
  senderName?: string | null
  text?: string | null
  ts?: number | string | null
}

export type GroupMessageEventMeta = {
  type: string
  actorId?: string | null
  actorName?: string | null
  targets?: Array<{ uid: string; name: string }>
  newName?: string | null
}
