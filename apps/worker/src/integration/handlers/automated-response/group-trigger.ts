import {
  channelGroupService,
  integrationTelegramPersonalService,
  integrationZaloPersonalService,
} from "@chatbotx.io/business"
import type {
  ContactInboxModel,
  ConversationModel,
  MessageModel,
} from "@chatbotx.io/database/types"

const DEFAULT_GROUP_AI_PREFIXES = ["/ai", "/bot", "!bot"]
const LEADING_WHITESPACE_RE = /^\s/

export type GroupAutomationTriggerResult = {
  allowed: boolean
  normalizedText: string | null
}

function readContentAttributes(
  message?: Pick<MessageModel, "contentAttributes"> | null,
): Record<string, unknown> | null {
  if (
    !message?.contentAttributes ||
    typeof message.contentAttributes !== "object"
  ) {
    return null
  }
  return message.contentAttributes as Record<string, unknown>
}

function hasOwnerMention(
  contentAttributes: Record<string, unknown> | null,
  ownerUid: string | null | undefined,
): boolean {
  if (!(ownerUid && contentAttributes)) {
    return false
  }
  const mentions = contentAttributes.mentions
  if (!Array.isArray(mentions)) {
    return false
  }
  return mentions.some(
    (entry) =>
      entry &&
      typeof entry === "object" &&
      "uid" in entry &&
      entry.uid === ownerUid,
  )
}

function matchAndStripPrefix(
  text: string | null | undefined,
  prefixes: string[],
): string | null {
  if (!text) {
    return null
  }
  const trimmed = text.trim()
  if (!trimmed) {
    return null
  }
  const lower = trimmed.toLowerCase()

  for (const rawPrefix of prefixes) {
    const prefix = rawPrefix.trim()
    if (!prefix) {
      continue
    }
    if (!lower.startsWith(prefix.toLowerCase())) {
      continue
    }
    const rest = trimmed.slice(prefix.length)
    if (rest.length > 0 && !LEADING_WHITESPACE_RE.test(rest)) {
      continue
    }
    return rest.trim()
  }

  return null
}

/**
 * Decides whether an incoming group message should trigger keywords, flows,
 * product matching, global router, or AI replies.
 *
 * Non-group conversations pass unconditionally. Group conversations follow the
 * per-group `aiTriggerMode` or fallback channel `groupAiTriggerMode`
 * (`mention_or_prefix` | `all` | `off`).
 */
export async function evaluateGroupAutomationTrigger({
  conversation,
  contactInbox,
  triggerMessage,
}: {
  conversation: Pick<ConversationModel, "id" | "workspaceId" | "groupId">
  contactInbox: Pick<ContactInboxModel, "id" | "inboxId" | "channel">
  triggerMessage?: Pick<
    MessageModel,
    "senderType" | "text" | "contentAttributes"
  > | null
}): Promise<GroupAutomationTriggerResult> {
  if (!conversation.groupId) {
    return {
      allowed: true,
      normalizedText: triggerMessage?.text ?? null,
    }
  }

  const [group, zaloIntegration, telegramIntegration] = await Promise.all([
    channelGroupService.findById({
      workspaceId: conversation.workspaceId,
      id: conversation.groupId,
    }),
    contactInbox.channel === "zaloPersonal"
      ? integrationZaloPersonalService.findByInboxIdForWorkspace({
          workspaceId: conversation.workspaceId,
          inboxId: contactInbox.inboxId,
        })
      : Promise.resolve(null),
    contactInbox.channel === "telegramPersonal"
      ? integrationTelegramPersonalService.findByInboxIdForWorkspace({
          workspaceId: conversation.workspaceId,
          inboxId: contactInbox.inboxId,
        })
      : Promise.resolve(null),
  ])

  const integration = zaloIntegration ?? telegramIntegration
  const ownerUid =
    zaloIntegration?.zaloUserId ?? telegramIntegration?.telegramUserId
  const contentAttributes = readContentAttributes(triggerMessage)
  if (contentAttributes?.readOnly === true) {
    return { allowed: false, normalizedText: null }
  }

  const mode =
    group?.aiTriggerMode ??
    integration?.groupAiTriggerMode ??
    "mention_or_prefix"

  if (mode === "off") {
    return { allowed: false, normalizedText: null }
  }

  if (mode === "all") {
    return {
      allowed: true,
      normalizedText: triggerMessage?.text ?? null,
    }
  }

  if (hasOwnerMention(contentAttributes, ownerUid)) {
    return {
      allowed: true,
      normalizedText: triggerMessage?.text ?? null,
    }
  }

  let prefixes = DEFAULT_GROUP_AI_PREFIXES
  if (group?.aiTriggerPrefixes && group.aiTriggerPrefixes.length > 0) {
    prefixes = group.aiTriggerPrefixes
  } else if (
    integration?.groupAiTriggerPrefixes &&
    integration.groupAiTriggerPrefixes.length > 0
  ) {
    prefixes = integration.groupAiTriggerPrefixes
  }

  const strippedText = matchAndStripPrefix(triggerMessage?.text, prefixes)
  if (strippedText !== null) {
    return {
      allowed: true,
      normalizedText: strippedText,
    }
  }

  return { allowed: false, normalizedText: null }
}

/**
 * Builds quote metadata for AI/bot replies in a group conversation so the
 * reply visually references the participant message that triggered it.
 */
export function buildGroupReplyAttributes(
  conversation: Pick<ConversationModel, "groupId">,
  triggerMessage?: Pick<
    MessageModel,
    "sourceId" | "text" | "createdAt" | "contentAttributes"
  > | null,
): Record<string, unknown> | undefined {
  if (!(conversation.groupId && triggerMessage?.sourceId)) {
    return
  }

  const attrs = readContentAttributes(triggerMessage)
  const rawSender = attrs?.groupSender
  const groupSender =
    rawSender && typeof rawSender === "object"
      ? (rawSender as { externalUserId?: unknown; displayName?: unknown })
      : null

  return {
    quote: {
      msgId: triggerMessage.sourceId,
      ...(typeof groupSender?.externalUserId === "string"
        ? { senderId: groupSender.externalUserId }
        : {}),
      ...(typeof groupSender?.displayName === "string"
        ? { senderName: groupSender.displayName }
        : {}),
      ...(typeof triggerMessage.text === "string"
        ? { text: triggerMessage.text }
        : {}),
      ts: triggerMessage.createdAt
        ? triggerMessage.createdAt.getTime()
        : Date.now(),
    },
  }
}
