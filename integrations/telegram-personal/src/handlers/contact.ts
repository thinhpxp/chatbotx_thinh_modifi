import type { ContactHandlers, IncomingContact } from "@chatbotx.io/sdk"
import type { TelegramClient } from "@mtcute/core/client.js"
import { resolveTelegramPeer } from "../lib/peer-cache"
import {
  nonEmpty,
  normalizeTelegramPhone,
  toTelegramGroupInfo,
  toTelegramGroupMember,
  toTelegramUserDisplayName,
} from "../lib/peer-mappers"
import { parseTelegramThreadTarget } from "../lib/thread-target"
import { withTelegramApi } from "../lib/with-api"
import type {
  TelegramPersonalAuthValue,
  TelegramPersonalGroupInfo,
  TelegramPersonalGroupMemberInfo,
} from "../schema"

export const fetchTelegramGroupDetails = async (
  client: TelegramClient,
  groupId: string,
  memberLimit = 200,
): Promise<{
  group: TelegramPersonalGroupInfo | null
  members: TelegramPersonalGroupMemberInfo[]
}> => {
  const peer = await resolveTelegramPeer(client, groupId)
  const chat = await client.getChat(peer)
  const group = chat.type === "chat" ? toTelegramGroupInfo(chat) : null
  if (!group) {
    return { group: null, members: [] }
  }
  if (group.chatKind === "channel") {
    return { group, members: [] }
  }
  const rawMembers = await client.getChatMembers(peer, {
    limit: Math.min(memberLimit, 200),
  })
  const adminIds: string[] = []
  let creatorId: string | null = null
  const members: TelegramPersonalGroupMemberInfo[] = []
  for (const m of rawMembers) {
    const info = toTelegramGroupMember(m)
    if (info.role === "owner") {
      creatorId = info.uid
    } else if (info.role === "admin") {
      adminIds.push(info.uid)
    }
    members.push(info)
  }
  return {
    group: { ...group, creatorId, adminIds },
    members,
  }
}

const getProfile: ContactHandlers<TelegramPersonalAuthValue>["getProfile"] =
  async ({ ctx, data: { sourceId } }) => {
    const { threadId, isGroup } = parseTelegramThreadTarget(sourceId)
    if (isGroup) {
      const chat = await withTelegramApi(ctx, async (client) => {
        const peer = await resolveTelegramPeer(client, threadId)
        return await client.getChat(peer)
      })
      const name = chat.type === "chat" ? nonEmpty(chat.title) : undefined
      return {
        sourceId,
        ...(name ? { firstName: name } : {}),
      } satisfies IncomingContact
    }
    const users = await withTelegramApi(ctx, async (client) => {
      const peer = await resolveTelegramPeer(client, threadId)
      return await client.getUsers(peer)
    })
    const user = users[0]
    if (!user) {
      return { sourceId }
    }
    const firstName = nonEmpty(user.firstName)
    const lastName = nonEmpty(user.lastName)
    const resolvedFirstName =
      firstName ?? (lastName ? undefined : toTelegramUserDisplayName(user))
    const username = nonEmpty(user.username)
    const phoneNumber = normalizeTelegramPhone(user.phoneNumber)
    return {
      sourceId,
      ...(resolvedFirstName ? { firstName: resolvedFirstName } : {}),
      ...(lastName ? { lastName } : {}),
      ...(username ? { sourceUsername: username } : {}),
      ...(phoneNumber ? { phoneNumber } : {}),
    }
  }

/**
 * Telegram peer photos are MTProto binary locations rather than direct HTTPS
 * URLs; avatars are fetched asynchronously during contact/history sync via the
 * active session and stored in ChatbotX storage.
 */
const getContactProfilePicUrl: ContactHandlers<TelegramPersonalAuthValue>["getContactProfilePicUrl"] =
  () => Promise.resolve(null)

export const contactHandlers: Partial<
  ContactHandlers<TelegramPersonalAuthValue>
> = {
  getProfile,
  getContactProfilePicUrl,
}
