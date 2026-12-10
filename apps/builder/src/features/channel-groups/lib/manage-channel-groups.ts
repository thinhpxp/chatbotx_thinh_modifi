import {
  channelGroupService,
  integrationTelegramPersonalService,
  integrationZaloPersonalService,
} from "@chatbotx.io/business"
import {
  ChatbotXException,
  notFoundException,
} from "@chatbotx.io/business/errors"
import type { ChannelGroupMemberRole } from "@chatbotx.io/database/partials"
import type { TelegramPersonalAuthValue } from "@chatbotx.io/integration-telegram-personal"
import type { ZaloPersonalAuthValue } from "@chatbotx.io/integration-zalo-personal"
import { toTelegramPersonalRequestError } from "@/features/integration-telegram-personal/lib/manage-telegram-personal"
import { toZaloPersonalRequestError } from "@/features/integration-zalo-personal/lib/manage-zalo-personal"
import { integrations } from "@/integration"

export async function listWorkspaceChannelGroups(input: {
  workspaceId: string
  inboxId?: string
  search?: string
  cursor?: string
  limit?: number
}) {
  return await channelGroupService.listGroups({
    workspaceId: input.workspaceId,
    inboxId: input.inboxId,
    search: input.search,
    cursorId: input.cursor,
    limit: input.limit,
  })
}

export async function getWorkspaceChannelGroup(input: {
  workspaceId: string
  id: string
}) {
  const group = await channelGroupService.findById({
    workspaceId: input.workspaceId,
    id: input.id,
  })
  if (!group) {
    throw notFoundException("Channel group not found")
  }
  return group
}

export async function updateWorkspaceChannelGroup(input: {
  workspaceId: string
  id: string
  isAllowed?: boolean
  aiTriggerMode?: "mention_or_prefix" | "all" | "off"
  aiTriggerPrefixes?: string[] | null
}) {
  return await channelGroupService.updateGroupSettings({
    workspaceId: input.workspaceId,
    groupId: input.id,
    isAllowed: input.isAllowed,
    aiTriggerMode: input.aiTriggerMode,
    aiTriggerPrefixes: input.aiTriggerPrefixes,
  })
}

export async function listWorkspaceChannelGroupMembers(input: {
  workspaceId: string
  groupId: string
  search?: string
  includeLeft?: boolean
  limit?: number
  offset?: number
}) {
  await getWorkspaceChannelGroup({
    workspaceId: input.workspaceId,
    id: input.groupId,
  })
  return await channelGroupService.listMembers({
    workspaceId: input.workspaceId,
    groupId: input.groupId,
    search: input.search,
    includeLeft: input.includeLeft,
    limit: input.limit,
    offset: input.offset,
  })
}

export async function syncWorkspaceChannelGroupMembers(input: {
  workspaceId: string
  groupId: string
}) {
  const group = await getWorkspaceChannelGroup({
    workspaceId: input.workspaceId,
    id: input.groupId,
  })

  if (group.channel === "telegramPersonal") {
    const integration =
      await integrationTelegramPersonalService.findByInboxIdForWorkspace({
        workspaceId: input.workspaceId,
        inboxId: group.inboxId,
      })
    let details: Awaited<
      ReturnType<
        typeof integrations.telegramPersonal.runAction<"getGroupDetails">
      >
    >
    try {
      details = await integrations.telegramPersonal.runAction(
        "getGroupDetails",
        {
          auth: integration.auth as TelegramPersonalAuthValue,
          groupId: group.sourceId,
          memberLimit: 200,
        },
      )
    } catch (error) {
      throw toTelegramPersonalRequestError(error)
    }
    if (!details || (!details.group && details.members.length === 0)) {
      throw notFoundException("Group or channel not found on Telegram")
    }
    const liveGroup = details.group
    const adminSet = new Set(liveGroup?.adminIds ?? [])
    const now = new Date()
    const updatedGroup = await channelGroupService.updateGroupSettings({
      workspaceId: input.workspaceId,
      groupId: group.id,
      name: liveGroup?.name || group.name,
      avatar: liveGroup?.avatar ?? group.avatar,
      memberCount: Math.max(
        liveGroup?.memberCount ?? 0,
        details.members.length,
      ),
      lastSyncedAt: now,
      metadata: {
        ...(group.metadata ?? {}),
        ...(liveGroup
          ? {
              chatKind: liveGroup.chatKind,
              accessHash: liveGroup.accessHash,
              username: liveGroup.username,
              isForum: liveGroup.isForum,
              readOnly: liveGroup.readOnly,
            }
          : {}),
        creatorId: liveGroup?.creatorId ?? null,
        adminIds: liveGroup?.adminIds ?? [],
      },
    })
    for (const member of details.members) {
      let role: ChannelGroupMemberRole = "member"
      if (liveGroup?.creatorId === member.uid) {
        role = "owner"
      } else if (adminSet.has(member.uid)) {
        role = "admin"
      }
      await channelGroupService.upsertMember({
        workspaceId: input.workspaceId,
        inboxId: group.inboxId,
        groupId: group.id,
        externalUserId: member.uid,
        displayName: member.displayName || member.username || member.uid,
        zaloName: member.username ?? null,
        avatar: member.avatar ?? null,
        role,
        lastSeenAt: now,
        leftAt: null,
      })
    }
    return {
      group: updatedGroup,
      syncedMembers: details.members.length,
    }
  }

  if (group.channel !== "zaloPersonal") {
    throw new ChatbotXException(
      "Member sync is only supported for Zalo personal or Telegram personal groups.",
      "channelGroupSyncUnsupported",
      400,
    )
  }

  const integration =
    await integrationZaloPersonalService.findByInboxIdForWorkspace({
      workspaceId: input.workspaceId,
      inboxId: group.inboxId,
    })

  let details: Awaited<
    ReturnType<typeof integrations.zaloPersonal.runAction<"getGroupDetails">>
  >
  try {
    details = await integrations.zaloPersonal.runAction("getGroupDetails", {
      auth: integration.auth as ZaloPersonalAuthValue,
      groupId: group.sourceId,
    })
  } catch (error) {
    throw toZaloPersonalRequestError(error)
  }

  if (!details || (!details.group && details.members.length === 0)) {
    throw notFoundException("Group not found on Zalo")
  }

  const liveGroup = details.group
  const adminSet = new Set(liveGroup?.adminIds ?? [])
  const now = new Date()
  const updatedGroup = await channelGroupService.updateGroupSettings({
    workspaceId: input.workspaceId,
    groupId: group.id,
    name: liveGroup?.name || group.name,
    avatar: liveGroup?.avatar ?? group.avatar,
    memberCount: Math.max(liveGroup?.memberCount ?? 0, details.members.length),
    lastSyncedAt: now,
    metadata: {
      ...(group.metadata ?? {}),
      creatorId: liveGroup?.creatorId ?? null,
      adminIds: liveGroup?.adminIds ?? [],
    },
  })

  const syncedUids = new Set<string>()
  for (const member of details.members) {
    syncedUids.add(member.uid)
    let role: ChannelGroupMemberRole = "member"
    if (liveGroup?.creatorId === member.uid) {
      role = "owner"
    } else if (adminSet.has(member.uid)) {
      role = "admin"
    }
    await channelGroupService.upsertMember({
      workspaceId: input.workspaceId,
      inboxId: group.inboxId,
      groupId: group.id,
      externalUserId: member.uid,
      displayName: member.displayName || member.zaloName || member.uid,
      zaloName: member.zaloName ?? null,
      avatar: member.avatar ?? null,
      role,
      lastSeenAt: now,
      leftAt: null,
    })
  }

  const existing = await channelGroupService.listMembers({
    workspaceId: input.workspaceId,
    groupId: group.id,
    includeLeft: false,
    limit: 200,
  })
  const missingUids = existing.members
    .map((m) => m.externalUserId)
    .filter((uid) => !syncedUids.has(uid))
  if (missingUids.length > 0) {
    await channelGroupService.markMembersLeft({
      workspaceId: input.workspaceId,
      groupId: group.id,
      externalUserIds: missingUids,
      leftAt: now,
    })
  }

  return {
    group: updatedGroup,
    syncedMembers: details.members.length,
  }
}

export async function promoteWorkspaceChannelGroupMember(input: {
  workspaceId: string
  groupId: string
  memberId: string
}) {
  const membersPage = await channelGroupService.listMembers({
    workspaceId: input.workspaceId,
    groupId: input.groupId,
    includeLeft: true,
    limit: 200,
  })
  const belongsToGroup = membersPage.members.some(
    (m) => m.id === input.memberId,
  )
  if (!belongsToGroup) {
    throw notFoundException("Group member not found in this group")
  }
  return await channelGroupService.promoteMemberToContact({
    workspaceId: input.workspaceId,
    memberId: input.memberId,
  })
}
