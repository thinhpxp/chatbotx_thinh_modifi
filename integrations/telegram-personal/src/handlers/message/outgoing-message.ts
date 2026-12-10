import { type StepType, stepTypes } from "@chatbotx.io/flow-config"
import {
  ChannelError,
  ChannelErrorCategory,
  type Context,
  type MessageHandlers,
  type OutgoingAttachment,
} from "@chatbotx.io/sdk"
import type { InputMediaLike } from "@mtcute/core"
import { toTelegramPersonalChannelError } from "../../lib/error-mapper"
import {
  type LoadedOutgoingMedia,
  loadOutgoingMedia,
  type OutgoingMediaKind,
} from "../../lib/outgoing-media"
import { OWN_SEND_TTL_SECONDS, ownSendKey } from "../../lib/own-sends"
import { resolveTelegramPeer } from "../../lib/peer-cache"
import { parseTelegramThreadTarget } from "../../lib/thread-target"
import { withTelegramApi } from "../../lib/with-api"
import type { TelegramPersonalAuthValue } from "../../schema"

/** Telegram MTProto enforces a 4096-character maximum on text messages. */
export const TELEGRAM_PERSONAL_SEND_CHUNK = 4096

/** Maximum images per Telegram media group (album). */
export const TELEGRAM_PERSONAL_IMAGES_PER_MESSAGE = 10

/** Flow steps `sendFlowStep` handles; pinned to channel rules by tests. */
export const handledFlowStepTypes = [
  stepTypes.enum.sendText,
  stepTypes.enum.sendImage,
  stepTypes.enum.sendMultipleImages,
  stepTypes.enum.sendGif,
  stepTypes.enum.sendFile,
  stepTypes.enum.sendVideo,
  stepTypes.enum.sendAudio,
] as const satisfies readonly StepType[]

export const splitTelegramText = (
  text: string,
  max = TELEGRAM_PERSONAL_SEND_CHUNK,
): string[] => {
  const chunks: string[] = []
  let rest = text.trim()
  while (rest.length > max) {
    const window = rest.slice(0, max)
    const breakAt = Math.max(window.lastIndexOf("\n"), window.lastIndexOf(" "))
    const cut = breakAt > max / 2 ? breakAt : max
    chunks.push(rest.slice(0, cut).trimEnd())
    rest = rest.slice(cut).trimStart()
  }
  if (rest) {
    chunks.push(rest)
  }
  return chunks
}

const requireThreadId = (sourceId: string | null | undefined): string => {
  if (!sourceId) {
    throw new ChannelError(
      "The contact has no Telegram id",
      ChannelErrorCategory.INVALID_RECIPIENT,
      { type: "telegramPersonalError" },
    )
  }
  return sourceId
}

type SendPlan = {
  text: string[]
  attachments: {
    url: string
    kind: OutgoingMediaKind
    name?: string | null
  }[]
  replyTo?: number
}

const DIGITS_ONLY_RE = /^\d+$/

const extractReplyTo = (
  contentAttributes: Record<string, unknown> | null | undefined,
): number | undefined => {
  const raw = contentAttributes?.quote
  if (!raw || typeof raw !== "object") {
    return
  }
  const rawMsgId = (raw as Record<string, unknown>).msgId
  if (
    typeof rawMsgId === "number" &&
    Number.isInteger(rawMsgId) &&
    rawMsgId > 0
  ) {
    return rawMsgId
  }
  if (typeof rawMsgId === "string") {
    const candidate = rawMsgId.split(":").pop() ?? ""
    if (DIGITS_ONLY_RE.test(candidate)) {
      const parsed = Number(candidate)
      return parsed > 0 ? parsed : undefined
    }
  }
  return
}

const toInputMedia = (item: LoadedOutgoingMedia): InputMediaLike => {
  switch (item.kind) {
    case "image":
      return {
        type: "photo",
        file: item.bytes,
        fileName: item.fileName,
        fileMime: item.mimeType,
      }
    case "gif":
      return {
        type: "video",
        file: item.bytes,
        fileName: item.fileName,
        fileMime: item.mimeType,
        isAnimated: true,
      }
    case "video":
      return {
        type: "video",
        file: item.bytes,
        fileName: item.fileName,
        fileMime: item.mimeType,
      }
    case "audio":
    case "voice":
      return {
        type: "audio",
        file: item.bytes,
        fileName: item.fileName,
        fileMime: item.mimeType,
      }
    default:
      return {
        type: "document",
        file: item.bytes,
        fileName: item.fileName,
        fileMime: item.mimeType,
      }
  }
}

/** Images go out as Telegram albums of up to ten; other files send one each. */
export const groupOutgoingMedia = (
  items: LoadedOutgoingMedia[],
): LoadedOutgoingMedia[][] => {
  const groups: LoadedOutgoingMedia[][] = []
  let album: LoadedOutgoingMedia[] = []
  for (const item of items) {
    if (item.kind === "image") {
      album.push(item)
      if (album.length === TELEGRAM_PERSONAL_IMAGES_PER_MESSAGE) {
        groups.push(album)
        album = []
      }
      continue
    }
    if (album.length > 0) {
      groups.push(album)
      album = []
    }
    groups.push([item])
  }
  if (album.length > 0) {
    groups.push(album)
  }
  return groups
}

const rememberOwnSends = async (
  ctx: Context<TelegramPersonalAuthValue>,
  threadId: string,
  messageIds: string[],
): Promise<void> => {
  if (!ctx.ephemeral || messageIds.length === 0) {
    return
  }
  await Promise.all(
    messageIds.map((id) =>
      ctx.ephemeral
        ?.put(ownSendKey(threadId, id), "1", OWN_SEND_TTL_SECONDS)
        .catch(() => undefined),
    ),
  )
}

const partialSendError = (error: unknown): ChannelError => {
  const mapped = toTelegramPersonalChannelError(error)
  if (!mapped.isRetryable) {
    return mapped
  }
  return new ChannelError(
    `Telegram send stopped partway: ${mapped.message}`,
    ChannelErrorCategory.UNKNOWN,
    { type: "telegramPersonalError" },
  ).setOriginError(error) as ChannelError
}

const sendPlan = async (
  ctx: Context<TelegramPersonalAuthValue>,
  sourceId: string,
  plan: SendPlan,
): Promise<string[]> => {
  const { threadId } = parseTelegramThreadTarget(sourceId)
  const loaded = await Promise.all(
    plan.attachments.map((item) =>
      loadOutgoingMedia(item.url, item.kind, item.name),
    ),
  )
  const groups = groupOutgoingMedia(loaded)
  if (plan.text.length === 0 && groups.length === 0) {
    throw new ChannelError(
      "Nothing to send to Telegram",
      ChannelErrorCategory.PAYLOAD_INVALID,
      { type: "telegramPersonalError" },
    )
  }

  return await withTelegramApi(ctx, async (client) => {
    const peer = await resolveTelegramPeer(client, threadId)
    const messageIds: string[] = []
    const record = async (ids: number[]): Promise<void> => {
      const strIds = ids.map(String)
      messageIds.push(...strIds)
      await rememberOwnSends(ctx, threadId, strIds)
    }

    try {
      for (const [index, text] of plan.text.entries()) {
        const replyTo = index === 0 ? plan.replyTo : undefined
        const sent = await client.sendText(peer, text, {
          ...(replyTo ? { replyTo } : {}),
        })
        await record([sent.id])
      }

      for (const [index, group] of groups.entries()) {
        const replyTo =
          plan.text.length === 0 && index === 0 ? plan.replyTo : undefined
        if (group.length > 1) {
          const sent = await client.sendMediaGroup(
            peer,
            group.map(toInputMedia),
            { ...(replyTo ? { replyTo } : {}) },
          )
          await record(sent.map((m) => m.id))
        } else {
          const first = group[0]
          if (first) {
            const sent = await client.sendMedia(peer, toInputMedia(first), {
              ...(replyTo ? { replyTo } : {}),
            })
            await record([sent.id])
          }
        }
      }
    } catch (error) {
      throw messageIds.length > 0 ? partialSendError(error) : error
    }

    return messageIds
  })
}

const kindOfAttachment = (
  attachment: OutgoingAttachment,
): OutgoingMediaKind => {
  if (attachment.fileType === "image") {
    return attachment.mimeType === "image/gif" ? "gif" : "image"
  }
  if (attachment.fileType === "video") {
    return "video"
  }
  if (attachment.fileType === "audio") {
    return "audio"
  }
  return "file"
}

export const sendMessage: MessageHandlers<TelegramPersonalAuthValue>["sendMessage"] =
  async ({ ctx, data: { contact, message } }) => {
    const sourceId = requireThreadId(contact.sourceId)
    const contentAttrs = message.contentAttributes ?? undefined
    const messageIds = await sendPlan(ctx, sourceId, {
      text: message.text ? splitTelegramText(message.text) : [],
      attachments: (message.attachments ?? [])
        .filter((attachment) => Boolean(attachment.url))
        .map((attachment) => ({
          url: attachment.url,
          kind: kindOfAttachment(attachment),
          name: attachment.name,
        })),
      replyTo: extractReplyTo(contentAttrs),
    })
    return { messageIds, sentCount: messageIds.length }
  }

const planFlowStep = (
  step: Parameters<
    MessageHandlers<TelegramPersonalAuthValue>["sendFlowStep"]
  >[0]["data"]["step"],
): SendPlan => {
  switch (step.stepType) {
    case stepTypes.enum.sendText:
      return { text: splitTelegramText(step.text), attachments: [] }
    case stepTypes.enum.sendImage:
      return { text: [], attachments: [{ url: step.url, kind: "image" }] }
    case stepTypes.enum.sendGif:
      return { text: [], attachments: [{ url: step.url, kind: "gif" }] }
    case stepTypes.enum.sendMultipleImages:
      return {
        text: [],
        attachments: step.images.map((image) => ({
          url: image.url,
          kind: "image" as const,
        })),
      }
    case stepTypes.enum.sendVideo:
      return { text: [], attachments: [{ url: step.url, kind: "video" }] }
    case stepTypes.enum.sendAudio:
      return { text: [], attachments: [{ url: step.url, kind: "audio" }] }
    case stepTypes.enum.sendFile:
      return { text: [], attachments: [{ url: step.url, kind: "file" }] }
    default:
      throw new ChannelError(
        `Telegram personal cannot send a ${step.stepType} step`,
        ChannelErrorCategory.PAYLOAD_INVALID,
        { type: "telegramPersonalError" },
      )
  }
}

export const sendFlowStep: MessageHandlers<TelegramPersonalAuthValue>["sendFlowStep"] =
  async ({ ctx, data: { contact, step } }) => {
    const sourceId = requireThreadId(contact.sourceId)
    const messageIds = await sendPlan(ctx, sourceId, planFlowStep(step))
    return { messageIds, sentCount: messageIds.length }
  }
