import { channelGroupService } from "@chatbotx.io/business"
import type {
  ContactInboxModel,
  ContactModel,
  ConversationModel,
  InboxModel,
} from "@chatbotx.io/database/types"
import {
  buildZaloGroupSourceId,
  isZaloGroupSourceId,
  parseZaloThreadTarget,
  type ZaloPersonalAuthValue,
  type ZaloPersonalGroupInfo,
  type ZaloPersonalGroupMemberInfo,
  integration as zaloPersonalIntegration,
} from "@chatbotx.io/integration-zalo-personal"
import { distributedStore } from "@chatbotx.io/redis"
import type { IncomingMessage } from "@chatbotx.io/sdk"
import { logger } from "../lib/logger"

const GROUP_INFO_CACHE_TTL_SECONDS = 900
const MEMBER_INFO_CACHE_TTL_SECONDS = 21_600

type GroupInboundResolution =
  | { handled: false }
  | { handled: true; drop: true }
  | {
      handled: true
      drop: false
      detected: {
        contact: ContactModel
        contactInbox: ContactInboxModel
        conversation: ConversationModel
        isNewContact: false
      }
      incomingMessage: IncomingMessage | null
    }

const loadCachedGroupDetails = async ({
  inboxId,
  groupId,
  auth,
  memberId,
  needGroupFetch,
  needMemberFetch,
}: {
  inboxId: string
  groupId: string
  auth: ZaloPersonalAuthValue
  memberId: string | null
  needGroupFetch: boolean
  needMemberFetch: boolean
}): Promise<{
  group: ZaloPersonalGroupInfo | null
  member: ZaloPersonalGroupMemberInfo | null
}> => {
  const groupCacheKey = `zalo-personal:group-info:${inboxId}:${groupId}`
  const memberCacheKey = memberId
    ? `zalo-personal:member-info:${inboxId}:${memberId}`
    : null

  const [cachedGroup, cachedMember] = await Promise.all([
    needGroupFetch
      ? distributedStore
          .get<ZaloPersonalGroupInfo>(groupCacheKey)
          .catch(() => null)
      : Promise.resolve(null),
    needMemberFetch && memberCacheKey
      ? distributedStore
          .get<ZaloPersonalGroupMemberInfo>(memberCacheKey)
          .catch(() => null)
      : Promise.resolve(null),
  ])

  const shouldCallZalo =
    (needGroupFetch && !cachedGroup) ||
    (needMemberFetch && memberId !== null && !cachedMember)

  if (!shouldCallZalo) {
    return { group: cachedGroup, member: cachedMember }
  }

  try {
    const details = await zaloPersonalIntegration.runAction("getGroupDetails", {
      auth,
      groupId,
      ...(memberId ? { memberIds: [memberId] } : { memberIds: [] }),
    })
    if (details.group) {
      await distributedStore
        .put(groupCacheKey, details.group, GROUP_INFO_CACHE_TTL_SECONDS)
        .catch(() => undefined)
    }
    const fetchedMember =
      memberId && details.members.length > 0
        ? (details.members.find((m) => m.uid === memberId) ??
          details.members[0])
        : null
    if (fetchedMember && memberCacheKey) {
      await distributedStore
        .put(memberCacheKey, fetchedMember, MEMBER_INFO_CACHE_TTL_SECONDS)
        .catch(() => undefined)
    }
    return {
      group: cachedGroup ?? details.group,
      member: cachedMember ?? fetchedMember ?? null,
    }
  } catch (error) {
    logger.warn(
      { err: error, inboxId, groupId, memberId },
      "Zalo group metadata fetch failed; using fallback values",
    )
    return { group: cachedGroup, member: cachedMember }
  }
}

export async function resolveZaloPersonalGroupInbound(props: {
  inbox: InboxModel
  integrationRow: {
    id: string
    auth: unknown
    groupReceiveMode?: unknown
    [x: string]: unknown
  }
  contactSourceId: string
  incomingMessage: IncomingMessage | null
}): Promise<GroupInboundResolution> {
  const { inbox, integrationRow, contactSourceId, incomingMessage } = props
  if (
    inbox.channel !== "zaloPersonal" ||
    !isZaloGroupSourceId(contactSourceId)
  ) {
    return { handled: false }
  }

  const receiveMode =
    typeof integrationRow.groupReceiveMode === "string"
      ? integrationRow.groupReceiveMode
      : "all"
  if (receiveMode === "off") {
    return { handled: true, drop: true }
  }

  const { threadId: groupId } = parseZaloThreadTarget(contactSourceId)
  const existingGroup = await channelGroupService.findByInboxAndSource({
    workspaceId: inbox.workspaceId,
    inboxId: inbox.id,
    sourceId: groupId,
  })
  if (receiveMode === "allowlist" && !existingGroup?.isAllowed) {
    return { handled: true, drop: true }
  }

  const rawAttrs =
    incomingMessage?.contentAttributes &&
    typeof incomingMessage.contentAttributes === "object"
      ? { ...incomingMessage.contentAttributes }
      : {}
  const rawSender =
    "zaloGroupSender" in rawAttrs &&
    rawAttrs.zaloGroupSender &&
    typeof rawAttrs.zaloGroupSender === "object"
      ? (rawAttrs.zaloGroupSender as { uid?: string; name?: string | null })
      : null
  const senderUid = rawSender?.uid ? String(rawSender.uid) : null

  const existingMember =
    existingGroup && senderUid
      ? await channelGroupService.findMemberByExternalUser({
          workspaceId: inbox.workspaceId,
          groupId: existingGroup.id,
          externalUserId: senderUid,
        })
      : null

  const { group: liveGroup, member: liveMember } = await loadCachedGroupDetails(
    {
      inboxId: inbox.id,
      groupId,
      auth: integrationRow.auth as ZaloPersonalAuthValue,
      memberId: senderUid,
      needGroupFetch: !existingGroup,
      needMemberFetch: Boolean(senderUid && !existingMember?.avatar),
    },
  )

  const anchor = await channelGroupService.ensureGroupConversation({
    workspaceId: inbox.workspaceId,
    inboxId: inbox.id,
    channel: inbox.channel,
    groupSourceId: groupId,
    anchorSourceId: buildZaloGroupSourceId(groupId),
    name: liveGroup?.name ?? existingGroup?.name ?? `Group ${groupId}`,
    avatar: liveGroup?.avatar ?? existingGroup?.avatar ?? null,
    memberCount: liveGroup?.memberCount ?? existingGroup?.memberCount ?? 0,
    ...(liveGroup
      ? {
          metadata: {
            creatorId: liveGroup.creatorId,
            adminIds: liveGroup.adminIds,
          },
        }
      : {}),
  })

  let resolvedMessage = incomingMessage
  if (senderUid && incomingMessage) {
    const isCreator = liveGroup?.creatorId === senderUid
    const isAdmin = liveGroup?.adminIds?.includes(senderUid) ?? false
    let role: "owner" | "admin" | undefined
    if (isCreator) {
      role = "owner"
    } else if (isAdmin) {
      role = "admin"
    }
    const displayName =
      liveMember?.displayName ||
      rawSender?.name ||
      existingMember?.displayName ||
      senderUid
    const member = await channelGroupService.upsertMember({
      workspaceId: inbox.workspaceId,
      inboxId: inbox.id,
      groupId: anchor.group.id,
      externalUserId: senderUid,
      displayName,
      zaloName: liveMember?.zaloName ?? existingMember?.zaloName ?? null,
      avatar: liveMember?.avatar ?? existingMember?.avatar ?? null,
      ...(role ? { role } : {}),
      lastSeenAt: new Date(),
      leftAt: null,
    })

    const { zaloGroupSender: _discardedSender, ...cleanAttrs } =
      rawAttrs as Record<string, unknown>
    resolvedMessage = {
      ...incomingMessage,
      contentAttributes: {
        ...cleanAttrs,
        groupSender: {
          memberId: member.id,
          externalUserId: member.externalUserId,
          displayName: member.displayName,
          avatar: member.avatar ?? null,
          linkedContactId: member.linkedContactId ?? null,
        },
      },
    }
  }

  return {
    handled: true,
    drop: false,
    detected: {
      contact: anchor.contact,
      contactInbox: anchor.contactInbox,
      conversation: anchor.conversation,
      isNewContact: false,
    },
    incomingMessage: resolvedMessage,
  }
}
