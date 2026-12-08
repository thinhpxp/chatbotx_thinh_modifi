import { createId } from "@chatbotx.io/utils"
import {
  and,
  asc,
  type DatabaseClient,
  db,
  desc,
  eq,
  ilike,
  inArray,
  isNull,
  lt,
  or,
  sql,
} from "../../client"
import type {
  ChannelGroupMemberRole,
  ContactSource,
  GroupAiTriggerMode,
} from "../../partials"
import {
  channelGroupMemberModel,
  channelGroupModel,
  contactInboxModel,
  contactModel,
  conversationModel,
} from "../../schema"
import type {
  ChannelGroupMemberModel,
  ChannelGroupModel,
  ContactInboxModel,
  ContactModel,
  ConversationModel,
} from "../../types"
import { likeContains } from "../../utils"

export type UpsertChannelGroupInput = {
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
}

export type UpsertChannelGroupMemberInput = {
  workspaceId: string
  groupId: string
  externalUserId: string
  displayName: string
  zaloName?: string | null
  avatar?: string | null
  role?: ChannelGroupMemberRole
  linkedContactId?: string | null
  lastSeenAt?: Date | null
  leftAt?: Date | null
}

export type ChannelGroupWithCounts = ChannelGroupModel & {
  conversationId: string | null
}

export const channelGroupRepository = {
  async findById(
    input: { workspaceId: string; id: string },
    tx: DatabaseClient = db,
  ): Promise<ChannelGroupModel | null> {
    const [row] = await tx
      .select()
      .from(channelGroupModel)
      .where(
        and(
          eq(channelGroupModel.workspaceId, input.workspaceId),
          eq(channelGroupModel.id, input.id),
        ),
      )
      .limit(1)
    return row ?? null
  },

  async findByInboxAndSource(
    input: { workspaceId: string; inboxId: string; sourceId: string },
    tx: DatabaseClient = db,
  ): Promise<ChannelGroupModel | null> {
    const [row] = await tx
      .select()
      .from(channelGroupModel)
      .where(
        and(
          eq(channelGroupModel.workspaceId, input.workspaceId),
          eq(channelGroupModel.inboxId, input.inboxId),
          eq(channelGroupModel.sourceId, input.sourceId),
        ),
      )
      .limit(1)
    return row ?? null
  },

  async findByConversationId(
    input: { workspaceId: string; conversationId: string },
    tx: DatabaseClient = db,
  ): Promise<ChannelGroupModel | null> {
    const [row] = await tx
      .select({ group: channelGroupModel })
      .from(conversationModel)
      .innerJoin(
        channelGroupModel,
        eq(channelGroupModel.id, conversationModel.groupId),
      )
      .where(
        and(
          eq(conversationModel.workspaceId, input.workspaceId),
          eq(conversationModel.id, input.conversationId),
          eq(channelGroupModel.workspaceId, input.workspaceId),
        ),
      )
      .limit(1)
    return row?.group ?? null
  },

  async upsertGroup(
    input: UpsertChannelGroupInput,
    tx: DatabaseClient = db,
  ): Promise<ChannelGroupModel> {
    const updateSet: Partial<typeof channelGroupModel.$inferInsert> = {
      name: input.name,
      updatedAt: new Date(),
    }
    if (input.avatar !== undefined) {
      updateSet.avatar = input.avatar
    }
    if (input.memberCount !== undefined) {
      updateSet.memberCount = input.memberCount
    }
    if (input.isAllowed !== undefined) {
      updateSet.isAllowed = input.isAllowed
    }
    if (input.lastSyncedAt !== undefined) {
      updateSet.lastSyncedAt = input.lastSyncedAt
    }
    if (input.metadata !== undefined) {
      updateSet.metadata = input.metadata
    }

    const [row] = await tx
      .insert(channelGroupModel)
      .values({
        id: createId(),
        workspaceId: input.workspaceId,
        inboxId: input.inboxId,
        channel: input.channel,
        sourceId: input.sourceId,
        name: input.name,
        avatar: input.avatar ?? null,
        memberCount: input.memberCount ?? 0,
        isAllowed: input.isAllowed ?? true,
        lastSyncedAt: input.lastSyncedAt ?? null,
        metadata: input.metadata ?? null,
      })
      .onConflictDoUpdate({
        target: [channelGroupModel.inboxId, channelGroupModel.sourceId],
        set: updateSet,
      })
      .returning()

    if (!row) {
      throw new Error("Failed to upsert channel group")
    }
    return row
  },

  async listGroups(
    input: {
      workspaceId: string
      inboxId?: string
      search?: string
      cursorId?: string
      limit?: number
    },
    tx: DatabaseClient = db,
  ): Promise<ChannelGroupWithCounts[]> {
    const limit = Math.min(Math.max(input.limit ?? 50, 1), 100)
    const conditions = [
      eq(channelGroupModel.workspaceId, input.workspaceId),
      input.inboxId
        ? eq(channelGroupModel.inboxId, input.inboxId)
        : undefined,
      input.search?.trim()
        ? ilike(channelGroupModel.name, likeContains(input.search.trim()))
        : undefined,
      input.cursorId ? lt(channelGroupModel.id, input.cursorId) : undefined,
    ].filter((c): c is NonNullable<typeof c> => c !== undefined)

    const rows = await tx
      .select({
        group: channelGroupModel,
        conversationId: conversationModel.id,
      })
      .from(channelGroupModel)
      .leftJoin(
        conversationModel,
        and(
          eq(conversationModel.groupId, channelGroupModel.id),
          eq(conversationModel.workspaceId, input.workspaceId),
        ),
      )
      .where(and(...conditions))
      .orderBy(desc(channelGroupModel.id))
      .limit(limit)

    return rows.map((row) => ({
      ...row.group,
      conversationId: row.conversationId ?? null,
    }))
  },

  async updateGroupSettings(
    input: {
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
    },
    tx: DatabaseClient = db,
  ): Promise<ChannelGroupModel | null> {
    const patch: Partial<typeof channelGroupModel.$inferInsert> = {
      updatedAt: new Date(),
    }
    if (input.isAllowed !== undefined) {
      patch.isAllowed = input.isAllowed
    }
    if (input.aiTriggerMode !== undefined) {
      patch.aiTriggerMode = input.aiTriggerMode
    }
    if (input.aiTriggerPrefixes !== undefined) {
      patch.aiTriggerPrefixes = input.aiTriggerPrefixes
    }
    if (input.name !== undefined) {
      patch.name = input.name
    }
    if (input.avatar !== undefined) {
      patch.avatar = input.avatar
    }
    if (input.memberCount !== undefined) {
      patch.memberCount = input.memberCount
    }
    if (input.lastSyncedAt !== undefined) {
      patch.lastSyncedAt = input.lastSyncedAt
    }
    if (input.metadata !== undefined) {
      patch.metadata = input.metadata
    }

    const [updated] = await tx
      .update(channelGroupModel)
      .set(patch)
      .where(
        and(
          eq(channelGroupModel.workspaceId, input.workspaceId),
          eq(channelGroupModel.id, input.groupId),
        ),
      )
      .returning()

    return updated ?? null
  },

  async findOrCreateGroupConversation(
    input: {
      workspaceId: string
      inboxId: string
      channel: string
      group: ChannelGroupModel
      anchorSourceId: string
      contactSource?: ContactSource
    },
    tx: DatabaseClient = db,
  ): Promise<{
    contact: ContactModel
    contactInbox: ContactInboxModel
    conversation: ConversationModel
  }> {
    const [existingAnchor] = await tx
      .select()
      .from(contactInboxModel)
      .where(
        and(
          eq(contactInboxModel.inboxId, input.inboxId),
          eq(contactInboxModel.sourceId, input.anchorSourceId),
        ),
      )
      .limit(1)

    let contact: ContactModel | undefined
    let contactInbox: ContactInboxModel | undefined

    if (existingAnchor) {
      contactInbox = existingAnchor
      const [existingContact] = await tx
        .select()
        .from(contactModel)
        .where(eq(contactModel.id, existingAnchor.contactId))
        .limit(1)
      contact = existingContact
    }

    if (!contact) {
      const [insertedContact] = await tx
        .insert(contactModel)
        .values({
          id: createId(),
          workspaceId: input.workspaceId,
          kind: "group",
          firstName: input.group.name,
          avatar: input.group.avatar,
          gender: "unknown",
          email: "",
        })
        .returning()
      contact = insertedContact
    } else if (
      contact.kind !== "group" ||
      contact.firstName !== input.group.name ||
      (input.group.avatar && contact.avatar !== input.group.avatar)
    ) {
      const [updatedContact] = await tx
        .update(contactModel)
        .set({
          kind: "group",
          firstName: input.group.name,
          ...(input.group.avatar ? { avatar: input.group.avatar } : {}),
          updatedAt: new Date(),
        })
        .where(eq(contactModel.id, contact.id))
        .returning()
      if (updatedContact) {
        contact = updatedContact
      }
    }

    if (!contact) {
      throw new Error("Failed to resolve group anchor contact")
    }

    if (!contactInbox) {
      const [insertedInbox] = await tx
        .insert(contactInboxModel)
        .values({
          id: createId(),
          originalContactId: contact.id,
          contactId: contact.id,
          inboxId: input.inboxId,
          channel: input.channel,
          source: input.contactSource ?? "inboundMessage",
          sourceId: input.anchorSourceId,
        })
        .onConflictDoUpdate({
          target: [contactInboxModel.inboxId, contactInboxModel.sourceId],
          set: { updatedAt: new Date() },
        })
        .returning()
      contactInbox = insertedInbox
    }

    if (!contactInbox) {
      throw new Error("Failed to resolve group anchor contactInbox")
    }

    const [existingConv] = await tx
      .select()
      .from(conversationModel)
      .where(
        and(
          eq(conversationModel.contactId, contact.id),
          eq(conversationModel.sourceId, input.anchorSourceId),
        ),
      )
      .limit(1)

    let conversation = existingConv
    if (!conversation) {
      const [insertedConv] = await tx
        .insert(conversationModel)
        .values({
          id: createId(),
          workspaceId: input.workspaceId,
          contactId: contact.id,
          groupId: input.group.id,
          sourceId: input.anchorSourceId,
        })
        .onConflictDoNothing()
        .returning()
      conversation = insertedConv
      if (!conversation) {
        const [winner] = await tx
          .select()
          .from(conversationModel)
          .where(
            and(
              eq(conversationModel.contactId, contact.id),
              eq(conversationModel.sourceId, input.anchorSourceId),
            ),
          )
          .limit(1)
        conversation = winner
      }
    } else if (conversation.groupId !== input.group.id) {
      const [updatedConv] = await tx
        .update(conversationModel)
        .set({ groupId: input.group.id, updatedAt: new Date() })
        .where(eq(conversationModel.id, conversation.id))
        .returning()
      if (updatedConv) {
        conversation = updatedConv
      }
    }

    if (!conversation) {
      throw new Error("Failed to resolve group anchor conversation")
    }

    return { contact, contactInbox, conversation }
  },

  async findMemberById(
    input: { workspaceId: string; memberId: string },
    tx: DatabaseClient = db,
  ): Promise<ChannelGroupMemberModel | null> {
    const [row] = await tx
      .select()
      .from(channelGroupMemberModel)
      .where(
        and(
          eq(channelGroupMemberModel.workspaceId, input.workspaceId),
          eq(channelGroupMemberModel.id, input.memberId),
        ),
      )
      .limit(1)
    return row ?? null
  },

  async findMemberByExternalUser(
    input: { workspaceId: string; groupId: string; externalUserId: string },
    tx: DatabaseClient = db,
  ): Promise<ChannelGroupMemberModel | null> {
    const [row] = await tx
      .select()
      .from(channelGroupMemberModel)
      .where(
        and(
          eq(channelGroupMemberModel.workspaceId, input.workspaceId),
          eq(channelGroupMemberModel.groupId, input.groupId),
          eq(channelGroupMemberModel.externalUserId, input.externalUserId),
        ),
      )
      .limit(1)
    return row ?? null
  },

  async upsertMember(
    input: UpsertChannelGroupMemberInput,
    tx: DatabaseClient = db,
  ): Promise<ChannelGroupMemberModel> {
    const updateSet: Partial<typeof channelGroupMemberModel.$inferInsert> = {
      displayName: input.displayName,
      updatedAt: new Date(),
      leftAt: input.leftAt ?? null,
    }
    if (input.zaloName !== undefined) {
      updateSet.zaloName = input.zaloName
    }
    if (input.avatar !== undefined) {
      updateSet.avatar = input.avatar
    }
    if (input.role !== undefined) {
      updateSet.role = input.role
    }
    if (input.linkedContactId !== undefined) {
      updateSet.linkedContactId = input.linkedContactId
    }
    if (input.lastSeenAt !== undefined) {
      updateSet.lastSeenAt = input.lastSeenAt
    }

    const [row] = await tx
      .insert(channelGroupMemberModel)
      .values({
        id: createId(),
        workspaceId: input.workspaceId,
        groupId: input.groupId,
        externalUserId: input.externalUserId,
        displayName: input.displayName,
        zaloName: input.zaloName ?? null,
        avatar: input.avatar ?? null,
        role: input.role ?? "member",
        linkedContactId: input.linkedContactId ?? null,
        lastSeenAt: input.lastSeenAt ?? null,
        leftAt: input.leftAt ?? null,
      })
      .onConflictDoUpdate({
        target: [
          channelGroupMemberModel.groupId,
          channelGroupMemberModel.externalUserId,
        ],
        set: updateSet,
      })
      .returning()

    if (!row) {
      throw new Error("Failed to upsert channel group member")
    }
    return row
  },

  async markMembersLeft(
    input: {
      workspaceId: string
      groupId: string
      externalUserIds: string[]
      leftAt?: Date
    },
    tx: DatabaseClient = db,
  ): Promise<void> {
    if (input.externalUserIds.length === 0) {
      return
    }
    await tx
      .update(channelGroupMemberModel)
      .set({
        leftAt: input.leftAt ?? new Date(),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(channelGroupMemberModel.workspaceId, input.workspaceId),
          eq(channelGroupMemberModel.groupId, input.groupId),
          inArray(
            channelGroupMemberModel.externalUserId,
            input.externalUserIds,
          ),
        ),
      )
  },

  async setMemberLinkedContact(
    input: { workspaceId: string; memberId: string; contactId: string | null },
    tx: DatabaseClient = db,
  ): Promise<ChannelGroupMemberModel | null> {
    const [row] = await tx
      .update(channelGroupMemberModel)
      .set({
        linkedContactId: input.contactId,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(channelGroupMemberModel.workspaceId, input.workspaceId),
          eq(channelGroupMemberModel.id, input.memberId),
        ),
      )
      .returning()
    return row ?? null
  },

  async linkContactToMatchingMembers(
    input: {
      workspaceId: string
      inboxId: string
      externalUserId: string
      contactId: string
    },
    tx: DatabaseClient = db,
  ): Promise<number> {
    const inboxGroups = await tx
      .select({ id: channelGroupModel.id })
      .from(channelGroupModel)
      .where(
        and(
          eq(channelGroupModel.workspaceId, input.workspaceId),
          eq(channelGroupModel.inboxId, input.inboxId),
        ),
      )
    if (inboxGroups.length === 0) {
      return 0
    }
    const updated = await tx
      .update(channelGroupMemberModel)
      .set({
        linkedContactId: input.contactId,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(channelGroupMemberModel.workspaceId, input.workspaceId),
          inArray(
            channelGroupMemberModel.groupId,
            inboxGroups.map((g) => g.id),
          ),
          eq(channelGroupMemberModel.externalUserId, input.externalUserId),
          isNull(channelGroupMemberModel.linkedContactId),
        ),
      )
      .returning({ id: channelGroupMemberModel.id })

    return updated.length
  },

  async listMembers(
    input: {
      workspaceId: string
      groupId: string
      search?: string
      includeLeft?: boolean
      limit?: number
      offset?: number
    },
    tx: DatabaseClient = db,
  ): Promise<{ members: ChannelGroupMemberModel[]; total: number }> {
    const limit = Math.min(Math.max(input.limit ?? 50, 1), 200)
    const offset = Math.max(input.offset ?? 0, 0)
    const searchTrimmed = input.search?.trim()
    const conditions = [
      eq(channelGroupMemberModel.workspaceId, input.workspaceId),
      eq(channelGroupMemberModel.groupId, input.groupId),
      input.includeLeft ? undefined : isNull(channelGroupMemberModel.leftAt),
      searchTrimmed
        ? or(
            ilike(
              channelGroupMemberModel.displayName,
              likeContains(searchTrimmed),
            ),
            ilike(
              channelGroupMemberModel.zaloName,
              likeContains(searchTrimmed),
            ),
          )
        : undefined,
    ].filter((c): c is NonNullable<typeof c> => c !== undefined)

    const where = and(...conditions)
    const [members, countRows] = await Promise.all([
      tx
        .select()
        .from(channelGroupMemberModel)
        .where(where)
        .orderBy(
          asc(channelGroupMemberModel.role),
          asc(channelGroupMemberModel.displayName),
          asc(channelGroupMemberModel.id),
        )
        .limit(limit)
        .offset(offset),
      tx
        .select({ count: sql<number>`count(*)::int` })
        .from(channelGroupMemberModel)
        .where(where),
    ])

    return {
      members,
      total: countRows[0]?.count ?? 0,
    }
  },
}
