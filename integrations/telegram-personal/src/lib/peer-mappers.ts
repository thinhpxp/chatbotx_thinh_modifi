import type { Chat, ChatMember, User } from "@mtcute/core"
import type {
  TelegramPersonalGroupInfo,
  TelegramPersonalGroupMemberInfo,
  TelegramPersonalSyncedContact,
} from "../schema"

const LEADING_PLUS_RE = /^\+/

export const nonEmpty = (
  value: string | null | undefined,
): string | undefined => (value?.trim() ? value.trim() : undefined)

export const normalizeTelegramPhone = (
  phone: string | null | undefined,
): string | null => {
  const clean = nonEmpty(phone)
  return clean ? `+${clean.replace(LEADING_PLUS_RE, "")}` : null
}

export const toTelegramUserDisplayName = (user: User): string => {
  const full = [user.firstName, user.lastName]
    .filter((part): part is string => Boolean(part?.trim()))
    .join(" ")
    .trim()
  if (full) {
    return full
  }
  if (user.username) {
    return `@${user.username}`
  }
  return String(user.id)
}

export const extractPeerAccessHash = (peer: User | Chat): string | null => {
  const raw = peer.raw as { accessHash?: { toString(): string } }
  return raw.accessHash ? raw.accessHash.toString() : null
}

const resolveTelegramChatKind = (
  chatType: Chat["chatType"],
): "group" | "supergroup" | "channel" | null => {
  if (chatType === "group") {
    return "group"
  }
  if (chatType === "supergroup") {
    return "supergroup"
  }
  if (chatType === "channel" || chatType === "gigagroup") {
    return "channel"
  }
  return null
}

export const toTelegramGroupInfo = (
  chat: Chat,
): TelegramPersonalGroupInfo | null => {
  const chatKind = resolveTelegramChatKind(chat.chatType)
  if (!chatKind) {
    return null
  }
  return {
    id: String(chat.id),
    name: chat.title,
    avatar: null,
    memberCount: chat.membersCount ?? 0,
    chatKind,
    accessHash: extractPeerAccessHash(chat),
    username: chat.username ?? null,
    isForum: chat.isForum,
    readOnly: chatKind === "channel" && !chat.isCreator && !chat.isAdmin,
    creatorId: null,
    adminIds: [],
  }
}

const resolveMemberRole = (
  status: ChatMember["status"],
): "owner" | "admin" | "member" => {
  if (status === "creator") {
    return "owner"
  }
  if (status === "admin") {
    return "admin"
  }
  return "member"
}

export const toTelegramGroupMember = (
  member: ChatMember,
): TelegramPersonalGroupMemberInfo => ({
  uid: String(member.user.id),
  displayName: toTelegramUserDisplayName(member.user),
  username: member.user.username ?? null,
  avatar: null,
  role: resolveMemberRole(member.status),
})

export const toTelegramSyncedContact = (
  user: User,
): TelegramPersonalSyncedContact => ({
  sourceId: String(user.id),
  accessHash: extractPeerAccessHash(user),
  firstName: nonEmpty(user.firstName) ?? null,
  lastName: nonEmpty(user.lastName) ?? null,
  username: nonEmpty(user.username) ?? null,
  phoneNumber: normalizeTelegramPhone(user.phoneNumber),
  isBot: user.isBot || String(user.id) === "777000",
})
