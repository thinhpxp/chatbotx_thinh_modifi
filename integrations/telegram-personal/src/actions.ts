import { fetchTelegramGroupDetails } from "./handlers/contact"
import { resolveTelegramPeer } from "./lib/peer-cache"
import {
  nonEmpty,
  normalizeTelegramPhone,
  toTelegramGroupInfo,
  toTelegramSyncedContact,
  toTelegramUserDisplayName,
} from "./lib/peer-mappers"
import { withTelegramApi } from "./lib/with-api"
import type {
  TelegramPersonalActions,
  TelegramPersonalGroupInfo,
} from "./schema"

const verifySession: TelegramPersonalActions["verifySession"] = async ({
  auth,
}) =>
  await withTelegramApi({ auth }, async (client) => {
    const me = await client.getMe()
    return {
      telegramUserId: String(me.id),
      displayName: toTelegramUserDisplayName(me),
      username: me.username ?? null,
      avatar: null,
      phoneNumber: normalizeTelegramPhone(me.phoneNumber),
    }
  })

const listGroups: TelegramPersonalActions["listGroups"] = async ({ auth }) =>
  await withTelegramApi({ auth }, async (client) => {
    const groups: TelegramPersonalGroupInfo[] = []
    for await (const dialog of client.iterDialogs({ archived: "keep" })) {
      if (dialog.peer.type !== "chat") {
        continue
      }
      const info = toTelegramGroupInfo(dialog.peer)
      if (info) {
        groups.push(info)
      }
    }
    return groups
  })

const getGroupDetails: TelegramPersonalActions["getGroupDetails"] = async ({
  auth,
  groupId,
  memberLimit,
}) =>
  await withTelegramApi(
    { auth },
    async (client) =>
      await fetchTelegramGroupDetails(client, groupId, memberLimit),
  )

const syncContacts: TelegramPersonalActions["syncContacts"] = async ({
  auth,
}) =>
  await withTelegramApi({ auth }, async (client) => {
    const users = await client.getContacts()
    return users
      .filter((u) => !(u.isSelf || u.isDeleted))
      .map(toTelegramSyncedContact)
  })

const findUserByQuery: TelegramPersonalActions["findUserByQuery"] = async ({
  auth,
  query,
}) => {
  const normalized = query.trim()
  if (!normalized) {
    return null
  }
  return await withTelegramApi({ auth }, async (client) => {
    try {
      const users = await client.getUsers(normalized)
      const user = users[0]
      if (!user || user.isDeleted) {
        return null
      }
      return {
        sourceId: String(user.id),
        displayName: toTelegramUserDisplayName(user),
        username: nonEmpty(user.username) ?? null,
        phoneNumber: normalizeTelegramPhone(user.phoneNumber),
      }
    } catch {
      return null
    }
  })
}

const pressCallbackButton: TelegramPersonalActions["pressCallbackButton"] =
  async ({ auth, threadId, msgId, callbackData }) =>
    await withTelegramApi({ auth }, async (client) => {
      const peer = await resolveTelegramPeer(client, threadId)
      const answer = await client.getCallbackAnswer({
        chatId: peer,
        message: Number(msgId),
        data: Buffer.from(callbackData, "base64url"),
      })
      return {
        message: "message" in answer && answer.message ? answer.message : null,
        alert: "alert" in answer ? Boolean(answer.alert) : false,
        url: "url" in answer && answer.url ? answer.url : null,
      }
    })

export const telegramPersonalActions: TelegramPersonalActions = {
  verifySession,
  listGroups,
  getGroupDetails,
  syncContacts,
  findUserByQuery,
  pressCallbackButton,
}
