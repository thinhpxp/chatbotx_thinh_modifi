import { type DatabaseClient, db, eq } from "@chatbotx.io/database/client"
import type {
  ChannelGroupMemberRole,
  GroupAiTriggerMode,
} from "@chatbotx.io/database/partials"
import { channelGroupRepository } from "@chatbotx.io/database/repositories"
import { contactModel } from "@chatbotx.io/database/schema"
import type {
  ChannelGroupMemberModel,
  ChannelGroupModel,
} from "@chatbotx.io/database/types"
import { BaseService } from "../base.service"
import { contactInboxService } from "../contact-inbox/service"
import { notFoundException } from "../errors"
import { integrationTelegramPersonalService } from "../integration-telegram-personal/service"
import { integrationZaloPersonalService } from "../integration-zalo-personal/service"

class ChannelGroupService extends BaseService {
  async ensureGroupConversation(input: {
    workspaceId: string
    inboxId: string
    channel: string
    groupSourceId: string
    anchorSourceId: string
    name: string
    avatar?: string | null
    memberCount?: number
    metadata?: ChannelGroupModel["metadata"]
  }) {
    return await db.transaction(async (tx) => {
      const group = await channelGroupRepository.upsertGroup(
        {
          workspaceId: input.workspaceId,
          inboxId: input.inboxId,
          channel: input.channel,
          sourceId: input.groupSourceId,
          name: input.name,
          avatar: input.avatar,
          memberCount: input.memberCount,
          metadata: input.metadata,
        },
        tx,
      )
      const anchor = await channelGroupRepository.findOrCreateGroupConversation(
        {
          workspaceId: input.workspaceId,
          inboxId: input.inboxId,
          channel: input.channel,
          group,
          anchorSourceId: input.anchorSourceId,
        },
        tx,
      )
      return { group, ...anchor }
    })
  }

  async findById(input: { workspaceId: string; id: string }) {
    return await channelGroupRepository.findById(input)
  }

  async findByInboxAndSource(input: {
    workspaceId: string
    inboxId: string
    sourceId: string
  }) {
    return await channelGroupRepository.findByInboxAndSource(input)
  }

  async findByConversationId(input: {
    workspaceId: string
    conversationId: string
  }) {
    return await channelGroupRepository.findByConversationId(input)
  }

  async listGroups(input: {
    workspaceId: string
    inboxId?: string
    search?: string
    cursorId?: string
    limit?: number
  }) {
    return await channelGroupRepository.listGroups(input)
  }

  async upsertGroupMetadata(input: {
    workspaceId: string
    inboxId: string
    channel: string
    sourceId: string
    name: string
    avatar?: string | null
    memberCount?: number
    isAllowed?: boolean
    lastSyncedAt?: Date | null
    metadata?: ChannelGroupModel["metadata"]
  }) {
    return await channelGroupRepository.upsertGroup(input)
  }

  async updateGroupSettings(input: {
    workspaceId: string
    groupId: string
    isAllowed?: boolean
    aiTriggerMode?: GroupAiTriggerMode
    aiTriggerPrefixes?: string[] | null
    name?: string
    avatar?: string | null
    memberCount?: number
    lastSyncedAt?: Date | null
    metadata?: ChannelGroupModel["metadata"]
  }) {
    const updated = await channelGroupRepository.updateGroupSettings(input)
    if (!updated) {
      throw notFoundException("Channel group not found")
    }
    return updated
  }

  async findMemberByExternalUser(input: {
    workspaceId: string
    groupId: string
    externalUserId: string
  }) {
    return await channelGroupRepository.findMemberByExternalUser(input)
  }

  async upsertMember(
    input: {
      workspaceId: string
      inboxId: string
      groupId: string
      externalUserId: string
      displayName: string
      zaloName?: string | null
      avatar?: string | null
      role?: ChannelGroupMemberRole
      linkedContactId?: string | null
      lastSeenAt?: Date | null
      leftAt?: Date | null
    },
    tx?: DatabaseClient,
  ): Promise<ChannelGroupMemberModel> {
    let linkedContactId = input.linkedContactId
    if (linkedContactId === undefined) {
      const existing = await contactInboxService.findLatestBySource({
        workspaceId: input.workspaceId,
        inboxId: input.inboxId,
        sourceId: input.externalUserId,
      })
      linkedContactId = existing?.contactId ?? null
    }
    return await channelGroupRepository.upsertMember(
      {
        workspaceId: input.workspaceId,
        groupId: input.groupId,
        externalUserId: input.externalUserId,
        displayName: input.displayName,
        zaloName: input.zaloName,
        avatar: input.avatar,
        role: input.role,
        linkedContactId,
        lastSeenAt: input.lastSeenAt,
        leftAt: input.leftAt,
      },
      tx,
    )
  }

  async markMembersLeft(input: {
    workspaceId: string
    groupId: string
    externalUserIds: string[]
    leftAt?: Date
  }) {
    await channelGroupRepository.markMembersLeft(input)
  }

  async linkContactToMatchingMembers(
    input: {
      workspaceId: string
      inboxId: string
      externalUserId: string
      contactId: string
    },
    tx?: DatabaseClient,
  ) {
    return await channelGroupRepository.linkContactToMatchingMembers(input, tx)
  }

  async listMembers(input: {
    workspaceId: string
    groupId: string
    search?: string
    includeLeft?: boolean
    limit?: number
    offset?: number
  }) {
    return await channelGroupRepository.listMembers(input)
  }

  async promoteMemberToContact(input: {
    workspaceId: string
    memberId: string
  }): Promise<{ contactId: string; memberId: string; isNew: boolean }> {
    const member = await channelGroupRepository.findMemberById({
      workspaceId: input.workspaceId,
      memberId: input.memberId,
    })
    if (!member) {
      throw notFoundException("Group member not found")
    }
    if (member.linkedContactId) {
      return {
        contactId: member.linkedContactId,
        memberId: member.id,
        isNew: false,
      }
    }
    const group = await channelGroupRepository.findById({
      workspaceId: input.workspaceId,
      id: member.groupId,
    })
    if (!group) {
      throw notFoundException("Channel group not found")
    }

    const { contactId, isNew } =
      group.channel === "telegramPersonal"
        ? await integrationTelegramPersonalService.findOrCreateContact({
            workspaceId: input.workspaceId,
            inboxId: group.inboxId,
            telegramUserId: member.externalUserId,
            firstName: member.displayName,
          })
        : await integrationZaloPersonalService.findOrCreateContact({
            workspaceId: input.workspaceId,
            inboxId: group.inboxId,
            zaloUserId: member.externalUserId,
            firstName: member.displayName,
          })

    if (member.avatar) {
      await db
        .update(contactModel)
        .set({ avatar: member.avatar, updatedAt: new Date() })
        .where(eq(contactModel.id, contactId))
    }

    await channelGroupRepository.setMemberLinkedContact({
      workspaceId: input.workspaceId,
      memberId: member.id,
      contactId,
    })

    return { contactId, memberId: member.id, isNew }
  }
}

export const channelGroupService = new ChannelGroupService()
