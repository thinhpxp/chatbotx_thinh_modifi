import {
  type Context,
  contentTypes,
  getMediaStoragePrefix,
  type IncomingAttachment,
  type IncomingFileType,
  type IncomingMessage,
  type MessageHandlers,
  messageTypes,
} from "@chatbotx.io/sdk"
import { createId } from "@chatbotx.io/utils"
import {
  storeIncomingImage,
  toStoredMediaFields,
} from "@chatbotx.io/utils/store-incoming-image"
import { downloadTelegramFileWithTimeout } from "../../lib/download-media"
import { logger } from "../../lib/logger"
import { ownSendKey } from "../../lib/own-sends"
import { sniffMediaMimeType } from "../../lib/sticker"
import {
  buildTelegramGroupSourceId,
  buildTelegramMessageSourceId,
} from "../../lib/thread-target"
import { withTelegramApi } from "../../lib/with-api"
import {
  type TelegramPersonalAuthValue,
  type TelegramPersonalMediaPayload,
  type TelegramPersonalMessagePayload,
  telegramPersonalMessagePayloadSchema,
} from "../../schema"

const MAX_DOWNLOAD_BYTES = 25 * 1024 * 1024

export type TelegramMediaDownloader = (fileId: string) => Promise<Buffer>

const ACTIVE_CONTENT_TYPE =
  /^(text\/html|application\/xhtml\+xml|image\/svg\+xml|application\/xml|text\/xml|text\/javascript|application\/javascript)$/

const sanitizeMimeType = (
  candidate: string | undefined,
  fallback: string,
): string => {
  const clean = candidate?.split(";")[0]?.trim().toLowerCase() ?? ""
  if (!clean || clean === "application/octet-stream") {
    return fallback
  }
  return ACTIVE_CONTENT_TYPE.test(clean) ? "application/octet-stream" : clean
}

const DEFAULT_MIME: Record<IncomingFileType, string> = {
  image: "image/jpeg",
  gif: "image/gif",
  video: "video/mp4",
  audio: "audio/ogg",
  file: "application/octet-stream",
}

const textMessage = (
  base: Omit<IncomingMessage, "contentType">,
  text: string,
): IncomingMessage => ({
  ...base,
  contentType: contentTypes.enum.text,
  text,
})

const formatLocationText = (
  location: NonNullable<TelegramPersonalMessagePayload["location"]>,
): string => {
  const url = `https://maps.google.com/?q=${location.latitude},${location.longitude}`
  return location.label ? `${location.label}\n${url}` : url
}

const formatContactCardText = (
  card: NonNullable<TelegramPersonalMessagePayload["contactCard"]>,
): string => {
  const name = [card.firstName, card.lastName]
    .filter((part): part is string => Boolean(part?.trim()))
    .join(" ")
    .trim()
  return [name, card.phoneNumber].filter(Boolean).join("\n")
}

const resolveIncomingFileSpec = (
  media: TelegramPersonalMediaPayload,
  bytes?: Buffer,
): {
  fileType: IncomingFileType
  mimeType: string
  isPhotoMessage: boolean
  profile: "media" | "original"
} => {
  const sniffed = bytes ? sniffMediaMimeType(bytes) : undefined
  if (media.kind === "sticker") {
    const isWebm =
      media.stickerFormat === "webm" ||
      media.mimeType === "video/webm" ||
      sniffed === "video/webm"
    if (isWebm) {
      return {
        fileType: "gif",
        mimeType: "video/webm",
        isPhotoMessage: false,
        profile: "original",
      }
    }
    const mime = sanitizeMimeType(
      sniffed ?? media.mimeType,
      media.stickerFormat === "tgs" ? "image/webp" : "image/webp",
    )
    return {
      fileType: "image",
      mimeType: mime,
      isPhotoMessage: false,
      profile: "original",
    }
  }
  if (media.kind === "photo") {
    return {
      fileType: "image",
      mimeType: sanitizeMimeType(sniffed ?? media.mimeType, "image/jpeg"),
      isPhotoMessage: true,
      profile: "media",
    }
  }
  if (media.kind === "gif") {
    return {
      fileType: "gif",
      mimeType: sanitizeMimeType(sniffed ?? media.mimeType, "video/mp4"),
      isPhotoMessage: false,
      profile: "original",
    }
  }
  if (media.kind === "video") {
    return {
      fileType: "video",
      mimeType: sanitizeMimeType(sniffed ?? media.mimeType, "video/mp4"),
      isPhotoMessage: false,
      profile: "original",
    }
  }
  if (media.kind === "voice" || media.kind === "audio") {
    return {
      fileType: "audio",
      mimeType: sanitizeMimeType(sniffed ?? media.mimeType, DEFAULT_MIME.audio),
      isPhotoMessage: false,
      profile: "original",
    }
  }
  return {
    fileType: "file",
    mimeType: sanitizeMimeType(sniffed ?? media.mimeType, DEFAULT_MIME.file),
    isPhotoMessage: false,
    profile: "original",
  }
}

const defaultDownloadMedia = async (
  ctx: Context<TelegramPersonalAuthValue>,
  fileId: string,
  fileSize?: number,
): Promise<Buffer> =>
  await withTelegramApi(
    ctx,
    async (client) =>
      await downloadTelegramFileWithTimeout(client, fileId, { fileSize }),
  )

const storeTelegramMedia = async (
  ctx: Context<TelegramPersonalAuthValue>,
  sourceId: string,
  media: TelegramPersonalMediaPayload,
  downloader?: TelegramMediaDownloader,
): Promise<IncomingAttachment | null> => {
  if (!media.fileId) {
    return null
  }
  if (
    media.kind === "sticker" &&
    media.stickerFormat === "tgs" &&
    !media.hasThumb
  ) {
    return null
  }
  if (media.size && media.size > MAX_DOWNLOAD_BYTES) {
    return null
  }
  let bytes: Buffer
  try {
    bytes = downloader
      ? await downloader(media.fileId)
      : await defaultDownloadMedia(ctx, media.fileId, media.size)
  } catch (error) {
    logger.warn(
      { err: error, mediaKind: media.kind, sourceId },
      "Telegram personal media download failed",
    )
    return null
  }
  if (bytes.length === 0 || bytes.length > MAX_DOWNLOAD_BYTES) {
    return null
  }
  const spec = resolveIncomingFileSpec(media, bytes)
  const stored = await storeIncomingImage({
    uploader: ctx.uploader,
    key: `${getMediaStoragePrefix(ctx)}/${createId()}`,
    bytes,
    mimeType: spec.mimeType,
    profile: spec.profile,
    acl: "public-read",
  })
  return {
    sourceId,
    fileType: spec.fileType,
    ...(media.fileName ? { name: media.fileName } : {}),
    ...(spec.isPhotoMessage ? { isPhotoMessage: true } : {}),
    ...toStoredMediaFields(stored),
  }
}

const fallbackPlaceholder = (media: TelegramPersonalMediaPayload): string => {
  if (media.kind === "sticker") {
    return "[sticker]"
  }
  if (media.fileName) {
    return `[${media.kind}: ${media.fileName}]`
  }
  return `[${media.kind}]`
}

export const toIncomingMessage = async (
  ctx: Context<TelegramPersonalAuthValue>,
  payload: TelegramPersonalMessagePayload,
  downloader?: TelegramMediaDownloader,
): Promise<IncomingMessage> => {
  const isGroupThread = payload.threadType === "group"
  const threadSourceId = isGroupThread
    ? buildTelegramGroupSourceId(payload.threadId)
    : payload.threadId
  const messageSourceId = buildTelegramMessageSourceId(
    threadSourceId,
    payload.msgId,
  )
  const base: Omit<IncomingMessage, "contentType"> = {
    sourceId: messageSourceId,
    messageType: payload.fromSelf
      ? messageTypes.enum.outgoing
      : messageTypes.enum.incoming,
    attachments: [],
  }

  if (payload.media) {
    const attachment = await storeTelegramMedia(
      ctx,
      messageSourceId,
      payload.media,
      downloader,
    )
    if (!attachment) {
      const notice = fallbackPlaceholder(payload.media)
      const caption = payload.text?.trim()
      if (caption && payload.text) {
        const leadingWhitespace =
          payload.text.length - payload.text.trimStart().length
        const shift = notice.length + 1 - leadingWhitespace
        return textMessage(
          {
            ...base,
            contentAttributes: { telegramFallbackPrefixShift: shift },
          },
          `${notice}\n${caption}`,
        )
      }
      return textMessage(base, notice)
    }
    return {
      ...base,
      contentType: contentTypes.enum.text,
      ...(payload.text?.trim() ? { text: payload.text } : {}),
      attachments: [attachment],
    }
  }

  if (payload.location) {
    return textMessage(base, formatLocationText(payload.location))
  }

  if (payload.contactCard) {
    return textMessage(base, formatContactCardText(payload.contactCard))
  }

  if (payload.msgKind === "unsupported" && !payload.text) {
    return textMessage(base, "[Unsupported Telegram message]")
  }

  return textMessage(base, payload.text ?? "")
}

const isOwnSendEcho = async (
  ctx: Context<TelegramPersonalAuthValue>,
  threadId: string,
  msgId: string,
): Promise<boolean> => {
  try {
    return (await ctx.ephemeral?.take(ownSendKey(threadId, msgId))) != null
  } catch {
    return false
  }
}

const shiftMentions = (
  mentions: TelegramPersonalMessagePayload["mentions"],
  shift: number,
) =>
  mentions?.map((mention) =>
    mention.len > 0
      ? { ...mention, pos: Math.max(0, mention.pos + shift) }
      : mention,
  )

const shiftEntities = (
  entities: TelegramPersonalMessagePayload["entities"],
  shift: number,
) =>
  entities?.flatMap((entity) => {
    const nextOffset = entity.offset + shift
    return nextOffset >= 0 ? [{ ...entity, offset: nextOffset }] : []
  })

export const buildTelegramEditContentAttributesPatch = (
  payload: Pick<
    TelegramPersonalMessagePayload,
    "buttons" | "entities" | "mentions" | "viaBot"
  >,
): Record<string, unknown> => ({
  telegramEntities: payload.entities ?? null,
  telegramButtons: payload.buttons ?? null,
  mentions: payload.mentions ?? null,
  telegramEdited: true,
  ...(payload.viaBot ? { viaBot: payload.viaBot } : {}),
})

export const receiveMessage: MessageHandlers<TelegramPersonalAuthValue>["receiveMessage"] =
  async ({ ctx, data }) => {
    const parsed = telegramPersonalMessagePayloadSchema.safeParse(data.payload)
    if (!parsed.success) {
      logger.warn(
        { issues: parsed.error.issues },
        "Dropping a Telegram personal message with an unexpected payload",
      )
      return null
    }
    const payload = parsed.data
    if (
      payload.fromSelf &&
      (await isOwnSendEcho(ctx, payload.threadId, payload.msgId))
    ) {
      return null
    }

    const baseMessage = await toIncomingMessage(ctx, payload)
    const isGroupThread = payload.threadType === "group"
    const threadSourceId = isGroupThread
      ? buildTelegramGroupSourceId(payload.threadId)
      : payload.threadId

    const rawBaseAttrs =
      baseMessage.contentAttributes &&
      typeof baseMessage.contentAttributes === "object"
        ? ({ ...baseMessage.contentAttributes } as Record<string, unknown>)
        : {}
    const prefixShift =
      typeof rawBaseAttrs.telegramFallbackPrefixShift === "number"
        ? rawBaseAttrs.telegramFallbackPrefixShift
        : 0
    rawBaseAttrs.telegramFallbackPrefixShift = undefined

    const shiftedMentions =
      prefixShift === 0
        ? payload.mentions
        : shiftMentions(payload.mentions, prefixShift)
    const shiftedEntities =
      prefixShift === 0
        ? payload.entities
        : shiftEntities(payload.entities, prefixShift)

    const extraAttrs: Record<string, unknown> = {
      chatKind: payload.chatKind,
      ...(shiftedMentions?.length ? { mentions: shiftedMentions } : {}),
      ...(shiftedEntities?.length ? { telegramEntities: shiftedEntities } : {}),
      ...(payload.buttons?.rows?.length
        ? { telegramButtons: payload.buttons }
        : {}),
      ...(payload.quote ? { quote: payload.quote } : {}),
      ...(payload.senderIsBot ? { senderIsBot: true } : {}),
      ...(payload.viaBot ? { viaBot: payload.viaBot } : {}),
      ...(payload.editTs ? { telegramEdited: true } : {}),
      ...(payload.readOnly ? { readOnly: true } : {}),
      ...(isGroupThread
        ? {
            telegramGroupSender: {
              uid: payload.senderId ?? payload.threadId,
              name: payload.senderName ?? null,
              username: payload.senderUsername ?? null,
            },
          }
        : {}),
    }

    const message: IncomingMessage = {
      ...baseMessage,
      contentAttributes: {
        ...rawBaseAttrs,
        ...extraAttrs,
      },
    }

    return {
      message,
      contact: {
        sourceId: threadSourceId,
        ...(!(isGroupThread || payload.fromSelf) && payload.senderName
          ? { firstName: payload.senderName }
          : {}),
        ...(!(isGroupThread || payload.fromSelf) && payload.senderUsername
          ? { sourceUsername: payload.senderUsername }
          : {}),
      },
      postbackAction: null,
      quickReplyAction: null,
      ref: null,
      occurredAt: payload.ts ? new Date(payload.ts) : null,
    }
  }
