import { channelGroupService, messageService } from "@chatbotx.io/business"
import type {
  ContactInboxModel,
  ContactModel,
  ConversationModel,
  InboxModel,
} from "@chatbotx.io/database/types"
import {
  buildTelegramGroupSourceId,
  buildTelegramMessageSourceId,
  isTelegramGroupSourceId,
  parseTelegramThreadTarget,
  type TelegramPersonalAuthValue,
  type TelegramPersonalGroupInfo,
  type TelegramPersonalGroupMemberInfo,
  integration as telegramPersonalIntegration,
} from "@chatbotx.io/integration-telegram-personal"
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
}: {
  inboxId: string
  groupId: string
  auth: TelegramPersonalAuthValue
  memberId: string | null
  needGroupFetch: boolean
}): Promise<{
  group: TelegramPersonalGroupInfo | null
  member: TelegramPersonalGroupMemberInfo | null
}> => {
  const groupCacheKey = `telegram-personal:group-info:${inboxId}:${groupId}`
  const memberCacheKey = memberId
    ? `telegram-personal:member-info:${inboxId}:${groupId}:${memberId}`
    : null

  const [cachedGroup, cachedMember] = await Promise.all([
    needGroupFetch
      ? distributedStore
          .get<TelegramPersonalGroupInfo>(groupCacheKey)
          .catch(() => null)
      : Promise.resolve(null),
    memberCacheKey
      ? distributedStore
          .get<TelegramPersonalGroupMemberInfo>(memberCacheKey)
          .catch(() => null)
      : Promise.resolve(null),
  ])

  if (!needGroupFetch || cachedGroup) {
    return { group: cachedGroup, member: cachedMember }
  }

  try {
    const details = await telegramPersonalIntegration.runAction(
      "getGroupDetails",
      {
        auth,
        groupId,
        memberLimit: 200,
      },
    )
    if (details.group) {
      await distributedStore
        .put(groupCacheKey, details.group, GROUP_INFO_CACHE_TTL_SECONDS)
        .catch(() => undefined)
    }
    const fetchedMember =
      memberId && details.members.length > 0
        ? (details.members.find((m) => m.uid === memberId) ?? null)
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
      "Telegram group metadata fetch failed; using fallback values",
    )
    return { group: cachedGroup, member: cachedMember }
  }
}

export async function resolveTelegramPersonalGroupInbound(props: {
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
    inbox.channel !== "telegramPersonal" ||
    !isTelegramGroupSourceId(contactSourceId)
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

  const { threadId: groupId } = parseTelegramThreadTarget(contactSourceId)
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
    "telegramGroupSender" in rawAttrs &&
    rawAttrs.telegramGroupSender &&
    typeof rawAttrs.telegramGroupSender === "object"
      ? (rawAttrs.telegramGroupSender as {
          uid?: string
          name?: string | null
          username?: string | null
        })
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
      auth: integrationRow.auth as TelegramPersonalAuthValue,
      memberId: senderUid,
      needGroupFetch: !existingGroup,
    },
  )

  const anchor = await channelGroupService.ensureGroupConversation({
    workspaceId: inbox.workspaceId,
    inboxId: inbox.id,
    channel: inbox.channel,
    groupSourceId: groupId,
    anchorSourceId: buildTelegramGroupSourceId(groupId),
    name: liveGroup?.name ?? existingGroup?.name ?? `Group ${groupId}`,
    avatar: liveGroup?.avatar ?? existingGroup?.avatar ?? null,
    memberCount: liveGroup?.memberCount ?? existingGroup?.memberCount ?? 0,
    ...(liveGroup
      ? {
          metadata: {
            creatorId: liveGroup.creatorId,
            adminIds: liveGroup.adminIds,
            chatKind: liveGroup.chatKind,
            accessHash: liveGroup.accessHash,
            username: liveGroup.username,
            isForum: liveGroup.isForum,
            readOnly: liveGroup.readOnly,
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
    const username =
      liveMember?.username ??
      rawSender?.username ??
      existingMember?.zaloName ??
      null
    const member = await channelGroupService.upsertMember({
      workspaceId: inbox.workspaceId,
      inboxId: inbox.id,
      groupId: anchor.group.id,
      externalUserId: senderUid,
      displayName,
      zaloName: username,
      avatar: liveMember?.avatar ?? existingMember?.avatar ?? null,
      ...(role ? { role } : {}),
      lastSeenAt: new Date(),
      leftAt: null,
    })

    const { telegramGroupSender: _discardedSender, ...cleanAttrs } =
      rawAttrs as Record<string, unknown>

    const rawQuote =
      cleanAttrs.quote && typeof cleanAttrs.quote === "object"
        ? { ...(cleanAttrs.quote as Record<string, unknown>) }
        : null
    if (
      rawQuote &&
      typeof rawQuote.msgId === "string" &&
      rawQuote.msgId &&
      !(rawQuote.text && rawQuote.senderName)
    ) {
      const targetSourceId = buildTelegramMessageSourceId(
        buildTelegramGroupSourceId(groupId),
        rawQuote.msgId,
      )
      const quotedRow = await messageService
        .findBySourceId({
          conversationId: anchor.conversation.id,
          sourceId: targetSourceId,
          workspaceId: inbox.workspaceId,
        })
        .catch(() => null)
      if (quotedRow) {
        const quotedAttrs =
          quotedRow.contentAttributes &&
          typeof quotedRow.contentAttributes === "object"
            ? (quotedRow.contentAttributes as Record<string, unknown>)
            : null
        const quotedSender =
          quotedAttrs?.groupSender &&
          typeof quotedAttrs.groupSender === "object"
            ? (quotedAttrs.groupSender as {
                displayName?: string
                externalUserId?: string
              })
            : null
        if (!rawQuote.senderName && quotedSender?.displayName) {
          rawQuote.senderName = quotedSender.displayName
        }
        if (!rawQuote.senderId && quotedSender?.externalUserId) {
          rawQuote.senderId = quotedSender.externalUserId
        }
        if (!rawQuote.text && quotedRow.text?.trim()) {
          rawQuote.text = quotedRow.text
          if (
            !rawQuote.entities &&
            Array.isArray(quotedAttrs?.telegramEntities) &&
            quotedAttrs.telegramEntities.length > 0
          ) {
            rawQuote.entities = quotedAttrs.telegramEntities
          }
        }
      } else if (
        !rawQuote.senderName &&
        typeof rawQuote.senderId === "string"
      ) {
        const quotedMember = await channelGroupService
          .findMemberByExternalUser({
            workspaceId: inbox.workspaceId,
            groupId: anchor.group.id,
            externalUserId: rawQuote.senderId,
          })
          .catch(() => null)
        if (quotedMember?.displayName) {
          rawQuote.senderName = quotedMember.displayName
        }
      }
      cleanAttrs.quote = rawQuote
    }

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
