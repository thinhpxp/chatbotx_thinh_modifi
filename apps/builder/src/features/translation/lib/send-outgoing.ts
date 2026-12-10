import { messageService } from "@chatbotx.io/business"
import { notFoundException } from "@chatbotx.io/business/errors"
import type {
  ContactInboxModel,
  ConversationModel,
  UserModel,
} from "@chatbotx.io/database/types"
import type { EditedTranslation } from "./create-translated-outgoing"

type CreateOutgoingArgs = Parameters<typeof messageService.createOutgoing>[0]

type GroupMentionInput = {
  uid: string
  pos: number
  len: number
  type?: number
}

async function resolveGroupContentAttributes(props: {
  workspaceId: string
  conversationId: string
  contactInboxSourceId?: string | null
  mentions?: GroupMentionInput[]
  quoteMessageId?: string
  quoteMessageCreatedAt?: Date
  isPrivateReply?: boolean
}): Promise<Record<string, unknown> | undefined> {
  const attrs: Record<string, unknown> = {}

  if (props.mentions && props.mentions.length > 0) {
    attrs.mentions = props.mentions
  }

  if (props.quoteMessageId) {
    const quoted = props.quoteMessageCreatedAt
      ? await messageService.findByIdWithUrls({
          workspaceId: props.workspaceId,
          id: props.quoteMessageId,
          createdAt: props.quoteMessageCreatedAt,
        })
      : await messageService.findForContact({
          messageId: props.quoteMessageId,
          conversationId: props.conversationId,
          workspaceId: props.workspaceId,
        })
    if (quoted.conversationId !== props.conversationId) {
      throw notFoundException("Quoted message not found")
    }
    const quotedAttrs =
      quoted.contentAttributes && typeof quoted.contentAttributes === "object"
        ? (quoted.contentAttributes as {
            groupSender?: { externalUserId?: string; displayName?: string }
          })
        : null
    const isFromSelf = quoted.messageType === "outgoing"
    const fallbackDmSenderId =
      !isFromSelf && props.contactInboxSourceId
        ? props.contactInboxSourceId
        : undefined
    const resolvedSenderId =
      quotedAttrs?.groupSender?.externalUserId ?? fallbackDmSenderId
    attrs.quote = {
      msgId: quoted.sourceId ?? quoted.id,
      ...(resolvedSenderId ? { senderId: resolvedSenderId } : {}),
      ...(isFromSelf ? { fromSelf: true } : {}),
      ...(quotedAttrs?.groupSender?.displayName
        ? { senderName: quotedAttrs.groupSender.displayName }
        : {}),
      ...(quoted.text ? { text: quoted.text } : {}),
      ts: quoted.createdAt.getTime(),
    }
  }

  if (Object.keys(attrs).length === 0) {
    return
  }
  if (props.isPrivateReply) {
    attrs.isPrivateReply = true
  }
  return attrs
}

/**
 * The one place an Inbox/API send decides whether translation is involved.
 * Without `translate: true` it is `messageService.createOutgoing` untouched, so
 * every existing caller and response is unchanged; with it, the send goes
 * through {@link createOutgoingWithTranslation} and the response carries
 * `translation`, `translationFallback` and `editedTranslationDiscarded`.
 */
export async function sendOutgoing<
  TInput extends {
    translate?: boolean
    editedTranslation?: EditedTranslation
    mentions?: GroupMentionInput[]
    quoteMessageId?: string
    quoteMessageCreatedAt?: Date
    isPrivateReply?: boolean
  },
>(props: {
  workspaceId: string
  conversation: ConversationModel
  contactInbox: ContactInboxModel
  input: TInput
  user?: Pick<UserModel, "id">
  sendFrom: CreateOutgoingArgs["sendFrom"]
}) {
  // Refuse before anything is queued, so API, CLI and MCP callers get the
  // error now instead of a 202 and a failure in the worker. The worker keeps
  // its own check: the window can close while the job waits.
  await messageService.assertManualSendWindowOpen({
    ...props,
    input: props.input as { flowId?: string; nodeId?: string },
  })

  const {
    translate,
    editedTranslation,
    mentions,
    quoteMessageId,
    quoteMessageCreatedAt,
    ...restInput
  } = props.input
  const groupContentAttributes = await resolveGroupContentAttributes({
    workspaceId: props.workspaceId,
    conversationId: props.conversation.id,
    contactInboxSourceId: props.contactInbox.sourceId,
    mentions,
    quoteMessageId,
    quoteMessageCreatedAt,
    isPrivateReply: restInput.isPrivateReply,
  })
  const input = groupContentAttributes
    ? { ...restInput, contentAttributes: groupContentAttributes }
    : restInput
  const base = {
    conversation: props.conversation,
    contactInbox: props.contactInbox,
    // Omitted, not `undefined`: a workspace-token send has no user.
    ...(props.user && { user: props.user }),
    sendFrom: props.sendFrom,
  }
  if (translate !== true) {
    return await messageService.createOutgoing({ ...base, input })
  }

  // Loaded only when asked for: most sends never translate, and this pulls in
  // the AI provider SDKs.
  const { createOutgoingWithTranslation } = await import(
    "./create-translated-outgoing"
  )
  const result = await createOutgoingWithTranslation({
    ...base,
    workspaceId: props.workspaceId,
    input,
    editedTranslation,
  })
  return result.message
    ? {
        ...result.message,
        translation: result.translation,
        translationFallback: result.translationFallback,
        editedTranslationDiscarded: result.editedTranslationDiscarded,
      }
    : result.message
}
