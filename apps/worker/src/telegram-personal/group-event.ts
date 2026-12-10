import {
  channelGroupService,
  conversationService,
  messageService,
  publishWorkspaceRealtimeEvent,
} from "@chatbotx.io/business"
import { buildTelegramGroupSourceId } from "@chatbotx.io/integration-telegram-personal"
import {
  RealtimeEventType,
  routeForConversation,
} from "@chatbotx.io/realtime-protocol"
import { createId } from "@chatbotx.io/utils"
import { channelTypes } from "@chatbotx.io/utils/channel"
import type { LowJobTelegramPersonalGroupEvent } from "@chatbotx.io/worker-config"

const formatGroupEventText = (
  event: LowJobTelegramPersonalGroupEvent["data"]["event"],
): string => {
  const names = (event.updateMembers ?? [])
    .map((m) => m.displayName)
    .filter(Boolean)
    .join(", ")
  switch (event.eventType) {
    case "join":
      return names ? `${names} joined the group` : "New member joined the group"
    case "leave":
      return names ? `${names} left the group` : "A member left the group"
    case "remove_member":
      return names
        ? `${names} was removed from the group`
        : "A member was removed from the group"
    case "update":
      return event.groupName
        ? `Group name changed to ${event.groupName}`
        : "Group info updated"
    case "update_avatar":
      return "Group avatar updated"
    default:
      return "Group activity updated"
  }
}

export async function handleTelegramPersonalGroupEvent(
  data: LowJobTelegramPersonalGroupEvent["data"],
): Promise<void> {
  const { workspaceId, inboxId, event } = data
  const existing = await channelGroupService.findByInboxAndSource({
    workspaceId,
    inboxId,
    sourceId: event.groupId,
  })
  if (!existing) {
    return
  }

  const nextName = event.groupName?.trim() || existing.name
  const occurredAt = event.ts ? new Date(event.ts) : new Date()

  const anchor = await channelGroupService.ensureGroupConversation({
    workspaceId,
    inboxId,
    channel: channelTypes.enum.telegramPersonal,
    groupSourceId: existing.sourceId,
    anchorSourceId: buildTelegramGroupSourceId(existing.sourceId),
    name: nextName,
    avatar: existing.avatar,
    memberCount: existing.memberCount,
  })

  const members = event.updateMembers ?? []
  switch (event.eventType) {
    case "join":
      await Promise.all(
        members.map((member) =>
          channelGroupService.upsertMember({
            workspaceId,
            inboxId,
            groupId: existing.id,
            externalUserId: member.uid,
            displayName: member.displayName,
            zaloName: member.username ?? null,
            lastSeenAt: occurredAt,
            leftAt: null,
          }),
        ),
      )
      break
    case "leave":
    case "remove_member":
      await channelGroupService.markMembersLeft({
        workspaceId,
        groupId: existing.id,
        externalUserIds: members.map((member) => member.uid),
        leftAt: occurredAt,
      })
      break
    default:
      break
  }

  const targets = members.map((member) => ({
    uid: member.uid,
    name: member.displayName,
  }))
  const { message, isNew } = await messageService.createOrUpdate({
    id: createId(),
    conversationId: anchor.conversation.id,
    contactInboxId: anchor.contactInbox.id,
    workspaceId,
    sourceId: `tgp-event:${event.groupId}:${event.eventType}:${event.ts ?? occurredAt.getTime()}`,
    senderType: "system",
    senderId: null,
    messageType: "activity",
    text: formatGroupEventText(event),
    contentType: "text",
    contentAttributes: {
      groupEvent: {
        type: event.eventType,
        actorId: event.actorId ?? null,
        targets,
        ...(event.groupName ? { newName: event.groupName } : {}),
      },
    },
    createdAt: occurredAt,
  })

  if (!isNew) {
    return
  }

  await conversationService.updateFlowStepState({
    workspaceId,
    conversationId: anchor.conversation.id,
    lastActivityAt: message.createdAt,
  })

  await publishWorkspaceRealtimeEvent(workspaceId, {
    eventType: RealtimeEventType.messageCreated,
    route: routeForConversation(anchor.conversation),
    data: { ...message, attachments: [] },
  })
}
