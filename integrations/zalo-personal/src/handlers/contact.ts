import type { ContactHandlers, IncomingContact } from "@chatbotx.io/sdk"
import { type API, ThreadType } from "zca-js"
import { parseZaloThreadTarget } from "../lib/thread-target"
import { withZaloApi } from "../lib/with-api"
import type {
  ZaloPersonalAuthValue,
  ZaloPersonalGroupInfo,
  ZaloPersonalGroupMemberInfo,
} from "../schema"

type ZaloProfile = {
  displayName?: string
  zaloName?: string
  avatar?: string
  phoneNumber?: string
  gender?: number
}

/** `getUserInfo` keys profiles by `<uid>_0`; older answers used the bare uid. */
export const pickProfile = (
  profiles: Record<string, unknown> | undefined,
  uid: string,
): ZaloProfile | undefined => {
  const profile = profiles?.[`${uid}_0`] ?? profiles?.[uid]
  return profile && typeof profile === "object"
    ? (profile as ZaloProfile)
    : undefined
}

/** Zalo's gender enum: 0 = male, 1 = female. */
const ZALO_GENDERS: Record<number, string | undefined> = {
  0: "male",
  1: "female",
}

const nonEmpty = (value: string | undefined): string | undefined =>
  value?.trim() ? value.trim() : undefined

export const fetchZaloProfile = async (
  api: API,
  uid: string,
): Promise<ZaloProfile | undefined> => {
  const info = await api.getUserInfo(uid)
  return pickProfile(info?.changed_profiles, uid)
}

const toIncomingContact = (
  sourceId: string,
  profile: ZaloProfile | undefined,
): IncomingContact => {
  const gender = ZALO_GENDERS[profile?.gender ?? -1]
  const name = nonEmpty(profile?.displayName ?? profile?.zaloName)
  const avatar = nonEmpty(profile?.avatar)
  const phoneNumber = nonEmpty(profile?.phoneNumber)
  return {
    sourceId,
    ...(name ? { firstName: name } : {}),
    ...(avatar ? { avatar } : {}),
    ...(phoneNumber ? { phoneNumber } : {}),
    ...(gender ? { gender } : {}),
  }
}

export const fetchZaloGroupInfo = async (
  api: API,
  groupId: string,
): Promise<ZaloPersonalGroupInfo | undefined> => {
  const response = await api.getGroupInfo(groupId)
  const raw = response?.gridInfoMap?.[groupId]
  if (!raw) {
    return
  }
  const memberIds = Array.isArray(raw.memVerList)
    ? raw.memVerList
        .map((entry) => String(entry).split("_")[0] ?? "")
        .filter(Boolean)
    : []
  return {
    groupId: String(raw.groupId || groupId),
    name: nonEmpty(raw.name) ?? groupId,
    avatar: nonEmpty(raw.fullAvt) ?? nonEmpty(raw.avt) ?? null,
    memberCount: raw.totalMember ?? memberIds.length,
    creatorId: raw.creatorId ? String(raw.creatorId) : null,
    adminIds: Array.isArray(raw.adminIds) ? raw.adminIds.map(String) : [],
    memberIds,
  }
}

export const fetchZaloGroupMembers = async (
  api: API,
  memberIds: string[],
): Promise<ZaloPersonalGroupMemberInfo[]> => {
  const unique = [...new Set(memberIds.filter(Boolean))]
  const members: ZaloPersonalGroupMemberInfo[] = []
  for (let start = 0; start < unique.length; start += PROFILE_BATCH) {
    const batch = unique.slice(start, start + PROFILE_BATCH)
    const response = await api.getGroupMembersInfo(batch)
    const profiles = response?.profiles ?? {}
    for (const uid of batch) {
      const profile = profiles[uid]
      if (!profile) {
        continue
      }
      members.push({
        uid: String(profile.id || uid),
        displayName:
          nonEmpty(profile.displayName) ?? nonEmpty(profile.zaloName) ?? uid,
        zaloName: nonEmpty(profile.zaloName) ?? null,
        avatar: nonEmpty(profile.avatar) ?? null,
      })
    }
  }
  return members
}

const getProfile: ContactHandlers<ZaloPersonalAuthValue>["getProfile"] =
  async ({ ctx, data: { sourceId } }) => {
    const { threadId, threadType } = parseZaloThreadTarget(sourceId)
    if (threadType === ThreadType.Group) {
      const group = await withZaloApi(ctx, (api) =>
        fetchZaloGroupInfo(api, threadId),
      )
      return {
        sourceId,
        ...(group?.name ? { firstName: group.name } : {}),
        ...(group?.avatar ? { avatar: group.avatar } : {}),
      }
    }
    const profile = await withZaloApi(ctx, (api) =>
      fetchZaloProfile(api, threadId),
    )
    return toIncomingContact(sourceId, profile)
  }

/** Users per `getUserInfo` call when many profiles are read at once. */
const PROFILE_BATCH = 50

/**
 * The contacts for many Zalo users, read in batches (the old message sync
 * creates a contact per person it finds). A user Zalo returns no profile for
 * still gets a contact with only the id.
 */
export const fetchZaloPersonalContacts = async (
  auth: ZaloPersonalAuthValue,
  uids: string[],
): Promise<Map<string, IncomingContact>> => {
  const contacts = new Map<string, IncomingContact>()
  const unique = [...new Set(uids)]
  for (let start = 0; start < unique.length; start += PROFILE_BATCH) {
    const batch = unique.slice(start, start + PROFILE_BATCH)
    const info = await withZaloApi({ auth }, (api) => api.getUserInfo(batch))
    for (const uid of batch) {
      contacts.set(
        uid,
        toIncomingContact(uid, pickProfile(info?.changed_profiles, uid)),
      )
    }
  }
  return contacts
}

const getContactProfilePicUrl: ContactHandlers<ZaloPersonalAuthValue>["getContactProfilePicUrl"] =
  async ({ ctx, data: { sourceId } }) => {
    const { threadId, threadType } = parseZaloThreadTarget(sourceId)
    if (threadType === ThreadType.Group) {
      const group = await withZaloApi(ctx, (api) =>
        fetchZaloGroupInfo(api, threadId),
      )
      return group?.avatar ?? null
    }
    const profile = await withZaloApi(ctx, (api) =>
      fetchZaloProfile(api, threadId),
    )
    return nonEmpty(profile?.avatar) ?? null
  }

export const contactHandlers: Partial<ContactHandlers<ZaloPersonalAuthValue>> =
  {
    getProfile,
    getContactProfilePicUrl,
  }
