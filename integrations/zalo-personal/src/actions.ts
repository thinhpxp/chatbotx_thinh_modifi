import { ChannelError, ChannelErrorCategory } from "@chatbotx.io/sdk"
import {
  fetchZaloGroupInfo,
  fetchZaloGroupMembers,
  fetchZaloProfile,
} from "./handlers/contact"
import { withZaloApi } from "./lib/with-api"
import type { ZaloPersonalActions } from "./schema"

const PHONE_DIGITS = /\D/g
const MIN_PHONE_DIGITS = 8
const MAX_PHONE_DIGITS = 15
export const FRIEND_REQUEST_MESSAGE_MAX = 150

/**
 * Zalo looks numbers up in international form without `+`; a Vietnamese
 * national number (`0912…`) becomes `84912…`. Returns `null` for something
 * that cannot be a phone number, so it is never sent to Zalo.
 */
export const normalizeZaloPhoneNumber = (raw: string): string | null => {
  const digits = raw.replace(PHONE_DIGITS, "")
  const international = digits.startsWith("0") ? `84${digits.slice(1)}` : digits
  return international.length >= MIN_PHONE_DIGITS &&
    international.length <= MAX_PHONE_DIGITS
    ? international
    : null
}

const findUserByPhone: ZaloPersonalActions["findUserByPhone"] = async ({
  auth,
  phoneNumber,
}) => {
  const normalized = normalizeZaloPhoneNumber(phoneNumber)
  if (!normalized) {
    return null
  }
  const found = await withZaloApi({ auth }, (api) => api.findUser(normalized))
  // Zalo answers "not found" (error 216) with empty data rather than an error.
  if (!found?.uid) {
    return null
  }
  return {
    uid: String(found.uid),
    displayName: found.display_name || found.zalo_name || "",
    zaloName: found.zalo_name || null,
    avatar: found.avatar || null,
  }
}

const sendFriendRequest: ZaloPersonalActions["sendFriendRequest"] = async ({
  auth,
  userId,
  message,
}) => {
  const text = message.trim()
  if (!(userId.trim() && text)) {
    throw new ChannelError(
      "A friend request needs a Zalo user id and a message",
      ChannelErrorCategory.PAYLOAD_INVALID,
      { type: "zaloPersonalError" },
    )
  }
  await withZaloApi({ auth }, (api) =>
    api.sendFriendRequest(
      text.slice(0, FRIEND_REQUEST_MESSAGE_MAX),
      userId.trim(),
    ),
  )
}

const verifySession: ZaloPersonalActions["verifySession"] = async ({ auth }) =>
  await withZaloApi({ auth }, async (api) => {
    const ownId = String(api.getOwnId())
    const profile = await fetchZaloProfile(api, ownId)
    return {
      zaloUserId: ownId,
      displayName: profile?.displayName || profile?.zaloName || ownId,
      avatar: profile?.avatar || null,
      phoneNumber: profile?.phoneNumber || null,
    }
  })

const GROUP_INFO_BATCH = 50

const listGroups: ZaloPersonalActions["listGroups"] = async ({ auth }) =>
  await withZaloApi({ auth }, async (api) => {
    const allGroups = await api.getAllGroups()
    const groupIds = Object.keys(allGroups?.gridVerMap ?? {})
    if (groupIds.length === 0) {
      return []
    }
    const groups: ZaloPersonalActions["listGroups"] extends (
      ...args: never[]
    ) => Promise<infer R>
      ? R
      : never = []
    for (let start = 0; start < groupIds.length; start += GROUP_INFO_BATCH) {
      const batch = groupIds.slice(start, start + GROUP_INFO_BATCH)
      const info = await api.getGroupInfo(batch)
      const infoMap = info?.gridInfoMap ?? {}
      for (const groupId of batch) {
        const raw = infoMap[groupId]
        if (!raw) {
          continue
        }
        const memberIds = Array.isArray(raw.memVerList)
          ? raw.memVerList
              .map((entry) => String(entry).split("_")[0] ?? "")
              .filter(Boolean)
          : []
        groups.push({
          groupId: String(raw.groupId || groupId),
          name: raw.name?.trim() || groupId,
          avatar: raw.fullAvt?.trim() || raw.avt?.trim() || null,
          memberCount: raw.totalMember ?? memberIds.length,
          creatorId: raw.creatorId ? String(raw.creatorId) : null,
          adminIds: Array.isArray(raw.adminIds) ? raw.adminIds.map(String) : [],
          memberIds,
        })
      }
    }
    return groups
  })

const getGroupDetails: ZaloPersonalActions["getGroupDetails"] = async ({
  auth,
  groupId,
  memberIds,
}) =>
  await withZaloApi({ auth }, async (api) => {
    const group = (await fetchZaloGroupInfo(api, groupId)) ?? null
    const idsToFetch = memberIds?.length ? memberIds : (group?.memberIds ?? [])
    const members =
      idsToFetch.length > 0 ? await fetchZaloGroupMembers(api, idsToFetch) : []
    return { group, members }
  })

export const zaloPersonalActions: ZaloPersonalActions = {
  findUserByPhone,
  sendFriendRequest,
  verifySession,
  listGroups,
  getGroupDetails,
}
