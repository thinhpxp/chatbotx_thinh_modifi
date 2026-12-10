import type { Chat, ChatMemberUpdate, Message, tl, User } from "@mtcute/core"
import type {
  TelegramButtonPayload,
  TelegramButtonVariant,
  TelegramGroupEventTypeName,
  TelegramMarkupPayload,
  TelegramMentionPayload,
  TelegramMessageEntityPayload,
  TelegramPersonalChatKind,
  TelegramPersonalGroupEventPayload,
  TelegramPersonalMediaPayload,
  TelegramPersonalMessagePayload,
  TelegramQuotePayload,
  TelegramViaBotPayload,
} from "../schema"

const extractAccessHash = (peer: User | Chat): string | null => {
  const raw = peer.raw as { accessHash?: { toString(): string } }
  return raw.accessHash ? raw.accessHash.toString() : null
}

const toUserDisplayName = (user: User): string => {
  const full = [user.firstName, user.lastName]
    .filter((part): part is string => Boolean(part?.trim()))
    .join(" ")
    .trim()
  if (full) {
    return full
  }
  if (user.username) {
    return `@${user.username}`
  }
  return String(user.id)
}

const resolveChatKind = (
  chat: Chat,
): "group" | "supergroup" | "channel" | null => {
  switch (chat.chatType) {
    case "group":
      return "group"
    case "supergroup":
      return "supergroup"
    case "channel":
    case "gigagroup":
      return "channel"
    default:
      return null
  }
}

const rawUserDisplayName = (raw: unknown, fallbackUid: number): string => {
  if (!raw || typeof raw !== "object" || (raw as { _?: string })._ !== "user") {
    return String(fallbackUid)
  }
  const u = raw as {
    id: number
    firstName?: string
    lastName?: string
    username?: string
  }
  const full = [u.firstName, u.lastName]
    .filter((part): part is string => Boolean(part?.trim()))
    .join(" ")
    .trim()
  return full || (u.username ? `@${u.username}` : String(u.id))
}

const rawUsername = (raw: unknown): string | null =>
  raw &&
  typeof raw === "object" &&
  (raw as { _?: string })._ === "user" &&
  typeof (raw as { username?: unknown }).username === "string"
    ? (raw as { username: string }).username
    : null

const LEADING_AT_RE = /^@/
const ALLOWED_TELEGRAM_PROTOCOLS = new Set([
  "http:",
  "https:",
  "tg:",
  "mailto:",
  "tel:",
])

const toSafeTelegramLinkUrl = (
  raw: string | null | undefined,
): string | null => {
  if (!raw) {
    return null
  }
  const trimmed = raw.trim()
  if (!trimmed) {
    return null
  }
  try {
    const parsed = new URL(trimmed)
    return ALLOWED_TELEGRAM_PROTOCOLS.has(parsed.protocol) ? trimmed : null
  } catch {
    return null
  }
}

const SUPPORTED_ENTITY_KINDS = new Set<TelegramMessageEntityPayload["kind"]>([
  "text_link",
  "url",
  "email",
  "phone_number",
  "bold",
  "italic",
  "underline",
  "strikethrough",
  "spoiler",
  "code",
  "pre",
  "blockquote",
  "bot_command",
  "hashtag",
  "cashtag",
  "mention",
  "text_mention",
])

const extractEntitiesFromList = (
  rawEntities: readonly Message["entities"][number][] | undefined,
  text: string,
): TelegramMessageEntityPayload[] | undefined => {
  if (!(text && rawEntities) || rawEntities.length === 0) {
    return
  }
  const items: TelegramMessageEntityPayload[] = []
  for (const entity of rawEntities) {
    if (
      entity.offset < 0 ||
      entity.length <= 0 ||
      entity.offset + entity.length > text.length
    ) {
      continue
    }
    const { params } = entity
    if (
      !SUPPORTED_ENTITY_KINDS.has(
        params.kind as TelegramMessageEntityPayload["kind"],
      )
    ) {
      continue
    }
    const base = {
      offset: entity.offset,
      length: entity.length,
    }
    if (params.kind === "text_link") {
      const safeUrl = toSafeTelegramLinkUrl(params.url)
      if (!safeUrl) {
        continue
      }
      items.push({ ...base, kind: "text_link", url: safeUrl })
      continue
    }
    if (params.kind === "text_mention") {
      items.push({
        ...base,
        kind: "text_mention",
        userId: String(params.userId),
      })
      continue
    }
    if (params.kind === "pre") {
      items.push({
        ...base,
        kind: "pre",
        ...(params.language ? { language: params.language } : {}),
      })
      continue
    }
    if (params.kind === "blockquote") {
      items.push({
        ...base,
        kind: "blockquote",
        ...(params.collapsible ? { collapsible: true } : {}),
      })
      continue
    }
    items.push({
      ...base,
      kind: params.kind as TelegramMessageEntityPayload["kind"],
    })
  }
  return items.length > 0 ? items : undefined
}

const extractTelegramEntities = (
  message: Message,
): TelegramMessageEntityPayload[] | undefined =>
  extractEntitiesFromList(message.entities, message.text ?? "")

const resolveButtonVariant = (
  style: tl.TypeKeyboardButtonStyle | undefined,
): TelegramButtonVariant | undefined => {
  if (!style) {
    return
  }
  if (style.bgPrimary) {
    return "primary"
  }
  if (style.bgDanger) {
    return "danger"
  }
  if (style.bgSuccess) {
    return "success"
  }
  return
}

const mapInlineButton = (
  btn: tl.TypeKeyboardInlineButton,
): TelegramButtonPayload | null => {
  const text = btn.text?.trim()
  if (!text) {
    return null
  }
  const variant = resolveButtonVariant(btn.style)
  const base = { text, ...(variant ? { variant } : {}) }
  switch (btn.type._) {
    case "inlineButtonTypeUrl": {
      const url = toSafeTelegramLinkUrl(btn.type.url)
      return url ? { ...base, kind: "url", url } : { ...base, kind: "disabled" }
    }
    case "inlineButtonTypeWebView": {
      const url = toSafeTelegramLinkUrl(btn.type.url)
      return url
        ? { ...base, kind: "webview", url }
        : { ...base, kind: "disabled" }
    }
    case "inlineButtonTypeUrlAuth":
    case "inputInlineButtonTypeUrlAuth": {
      const url = toSafeTelegramLinkUrl(btn.type.url)
      return url
        ? { ...base, kind: "url_auth", url }
        : { ...base, kind: "disabled" }
    }
    case "inlineButtonTypeUserProfile":
      return {
        ...base,
        kind: "url",
        url: `tg://user?id=${btn.type.userId}`,
      }
    case "inlineButtonTypeCallback":
      return {
        ...base,
        kind: "callback",
        callbackData: Buffer.from(btn.type.data).toString("base64url"),
        ...(btn.type.requiresPassword ? { requiresPassword: true } : {}),
      }
    case "inlineButtonTypeCopy":
      return {
        ...base,
        kind: "copy",
        copyText: btn.type.copyText || text,
      }
    case "inlineButtonTypeSwitchInline":
      return {
        ...base,
        kind: "switch_inline",
        ...(btn.type.query ? { query: btn.type.query } : {}),
      }
    case "inlineButtonTypeGame":
      return { ...base, kind: "game" }
    case "inlineButtonTypeBuy":
      return { ...base, kind: "pay" }
    case "inlineButtonTypeDisabled":
      return { ...base, kind: "disabled" }
    default:
      return null
  }
}

const mapReplyButton = (
  btn: tl.TypeKeyboardButton,
): TelegramButtonPayload | null => {
  const text = btn.text?.trim()
  if (!text) {
    return null
  }
  const variant = resolveButtonVariant(btn.style)
  const base = { text, ...(variant ? { variant } : {}) }
  switch (btn.type._) {
    case "buttonTypeSimpleWebView": {
      const url = toSafeTelegramLinkUrl(btn.type.url)
      return url
        ? { ...base, kind: "webview", url }
        : { ...base, kind: "reply_text" }
    }
    case "buttonTypeDefault":
      return { ...base, kind: "reply_text" }
    case "buttonTypeRequestPhone":
    case "buttonTypeRequestGeoLocation":
    case "buttonTypeRequestPoll":
    case "buttonTypeRequestPeer":
    case "inputButtonTypeRequestPeer":
      return { ...base, kind: "reply_request" }
    default:
      return { ...base, kind: "reply_text" }
  }
}

const extractTelegramButtons = (
  message: Message,
): TelegramMarkupPayload | undefined => {
  const { markup } = message
  if (!markup) {
    return
  }
  if (markup.type === "inline") {
    const rows = markup.buttons
      .map((row) =>
        row
          .map(mapInlineButton)
          .filter((item): item is TelegramButtonPayload => item !== null),
      )
      .filter((row) => row.length > 0)
    return rows.length > 0 ? { markupType: "inline", rows } : undefined
  }
  if (markup.type === "reply") {
    const rows = markup.buttons
      .map((row) =>
        row
          .map(mapReplyButton)
          .filter((item): item is TelegramButtonPayload => item !== null),
      )
      .filter((row) => row.length > 0)
    return rows.length > 0 ? { markupType: "reply", rows } : undefined
  }
  return
}

const extractViaBot = (message: Message): TelegramViaBotPayload | undefined => {
  const { viaBot } = message
  if (!viaBot) {
    return
  }
  return {
    id: String(viaBot.id),
    displayName: toUserDisplayName(viaBot),
    username: viaBot.username ?? null,
  }
}

const extractMentions = (
  message: Message,
  ownUserId: string,
  ownUsername: string | null | undefined,
): TelegramMentionPayload[] | undefined => {
  const text = message.text ?? ""
  const items: TelegramMentionPayload[] = []
  const normalizedOwnUsername = ownUsername
    ?.replace(LEADING_AT_RE, "")
    .toLowerCase()

  for (const entity of message.entities) {
    if (entity.params.kind === "text_mention") {
      items.push({
        uid: String(entity.params.userId),
        pos: entity.offset,
        len: entity.length,
      })
    } else if (entity.params.kind === "mention") {
      const mentionText = text
        .slice(entity.offset, entity.offset + entity.length)
        .replace(LEADING_AT_RE, "")
      const isSelfMention =
        normalizedOwnUsername &&
        mentionText.toLowerCase() === normalizedOwnUsername
      items.push({
        uid: isSelfMention ? ownUserId : `@${mentionText}`,
        username: mentionText,
        pos: entity.offset,
        len: entity.length,
      })
    }
  }

  // Telegram sets `isMention` when the current user is explicitly tagged even
  // if their username entity matched differently.
  if (message.isMention && !items.some((item) => item.uid === ownUserId)) {
    items.push({
      uid: ownUserId,
      ...(ownUsername ? { username: ownUsername } : {}),
      pos: 0,
      len: 0,
    })
  }

  return items.length > 0 ? items : undefined
}

const resolveReplySenderName = (
  sender:
    | NonNullable<Message["replyToMessage"]>["sender"]
    | Message["sender"]
    | undefined,
): string | null => {
  if (!sender) {
    return null
  }
  if (sender.type === "anonymous") {
    return sender.displayName
  }
  if (sender.type === "user") {
    return toUserDisplayName(sender)
  }
  if (sender.type === "chat") {
    return sender.title
  }
  return null
}

const describeReplyFallbackText = (
  info: ReturnType<typeof extractMediaAndKind>,
): string | null => {
  if (info.media) {
    switch (info.media.kind) {
      case "photo":
        return "[Photo]"
      case "gif":
        return "[GIF]"
      case "video":
        return "[Video]"
      case "voice":
        return "[Voice message]"
      case "audio":
        return info.media.fileName
          ? `[Audio: ${info.media.fileName}]`
          : "[Audio]"
      case "sticker":
        return "[Sticker]"
      default:
        return info.media.fileName ? `[File: ${info.media.fileName}]` : "[File]"
    }
  }
  if (info.location) {
    return info.location.label
      ? `[Location: ${info.location.label}]`
      : "[Location]"
  }
  if (info.contactCard) {
    const name = [info.contactCard.firstName, info.contactCard.lastName]
      .filter((part): part is string => Boolean(part?.trim()))
      .join(" ")
    return name ? `[Contact: ${name}]` : "[Contact]"
  }
  return null
}

const extractQuote = (
  message: Message,
  resolvedReply?: Message | null,
): TelegramQuotePayload | undefined => {
  const reply = message.replyToMessage
  if (!reply?.id) {
    return
  }
  const directSender = reply.sender
  const fallbackSender = resolvedReply?.sender
  const senderName =
    resolveReplySenderName(directSender) ??
    resolveReplySenderName(fallbackSender)

  const directSenderId =
    directSender && directSender.type !== "anonymous"
      ? String(directSender.id)
      : null
  const fallbackSenderId = fallbackSender ? String(fallbackSender.id) : null
  const senderId = directSenderId ?? fallbackSenderId

  const directQuoteText = reply.quoteText?.trim() ? reply.quoteText : null
  const resolvedMediaInfo = resolvedReply
    ? extractMediaAndKind(resolvedReply)
    : null
  let resolvedText: string | null = null
  if (resolvedReply?.text?.trim()) {
    resolvedText = resolvedReply.text
  } else if (resolvedMediaInfo) {
    resolvedText = describeReplyFallbackText(resolvedMediaInfo)
  }
  const text = directQuoteText ?? resolvedText

  let entities: TelegramMessageEntityPayload[] | undefined
  if (directQuoteText) {
    entities = extractEntitiesFromList(reply.quoteEntities, directQuoteText)
  } else if (resolvedReply?.text?.trim()) {
    entities = extractEntitiesFromList(
      resolvedReply.entities,
      resolvedReply.text,
    )
  }

  return {
    msgId: String(reply.id),
    senderId,
    senderName,
    text,
    ...(entities ? { entities } : {}),
    ...(resolvedMediaInfo?.media
      ? { mediaKind: resolvedMediaInfo.media.kind }
      : {}),
    ...(reply.isQuote ? { isQuote: true } : {}),
  }
}

const extractMediaAndKind = (
  message: Message,
): {
  msgKind: TelegramPersonalMessagePayload["msgKind"]
  media?: TelegramPersonalMediaPayload
  location?: TelegramPersonalMessagePayload["location"]
  contactCard?: TelegramPersonalMessagePayload["contactCard"]
} => {
  const { media } = message
  if (!media) {
    return { msgKind: "text" }
  }

  switch (media.type) {
    case "photo":
      return {
        msgKind: "photo",
        media: {
          kind: "photo",
          fileId: media.fileId,
          mimeType: "image/jpeg",
          size: media.fileSize,
          width: media.width,
          height: media.height,
        },
      }
    case "sticker": {
      let stickerFormat: "webp" | "webm" | "tgs" = "webp"
      if (media.sourceType === "video") {
        stickerFormat = "webm"
      } else if (media.sourceType === "animated") {
        stickerFormat = "tgs"
      }
      const fallbackThumb = media.thumbnails.at(-1)
      let stickerMime = "image/webp"
      if (stickerFormat === "tgs") {
        stickerMime = fallbackThumb ? "image/webp" : "application/x-tgsticker"
      } else if (stickerFormat === "webm") {
        stickerMime = "video/webm"
      }
      return {
        msgKind: "sticker",
        media: {
          kind: "sticker",
          stickerFormat,
          fileId:
            stickerFormat === "tgs"
              ? (fallbackThumb?.fileId ?? media.fileId)
              : media.fileId,
          mimeType: stickerMime,
          width: media.width || undefined,
          height: media.height || undefined,
          size: media.fileSize,
          hasThumb: Boolean(fallbackThumb),
        },
      }
    }
    case "video": {
      const isGif = media.isAnimation || media.isLegacyGif
      return {
        msgKind: isGif ? "gif" : "video",
        media: {
          kind: isGif ? "gif" : "video",
          fileId: media.fileId,
          mimeType: media.mimeType || "video/mp4",
          fileName: media.fileName ?? undefined,
          size: media.fileSize,
          width: media.width || undefined,
          height: media.height || undefined,
        },
      }
    }
    case "voice":
      return {
        msgKind: "voice",
        media: {
          kind: "voice",
          fileId: media.fileId,
          mimeType: media.mimeType || "audio/ogg",
          fileName: media.fileName ?? "voice.ogg",
          size: media.fileSize,
        },
      }
    case "audio":
      return {
        msgKind: "audio",
        media: {
          kind: "audio",
          fileId: media.fileId,
          mimeType: media.mimeType || "audio/mpeg",
          fileName: media.fileName ?? undefined,
          size: media.fileSize,
        },
      }
    case "document":
      return {
        msgKind: "file",
        media: {
          kind: "file",
          fileId: media.fileId,
          mimeType: media.mimeType || "application/octet-stream",
          fileName: media.fileName ?? undefined,
          size: media.fileSize,
        },
      }
    case "location":
    case "live_location":
      return {
        msgKind: "location",
        location: {
          latitude: media.latitude,
          longitude: media.longitude,
          label: null,
        },
      }
    case "venue":
      return {
        msgKind: "location",
        location: {
          latitude: media.location.latitude,
          longitude: media.location.longitude,
          label: [media.title, media.address].filter(Boolean).join(" — "),
        },
      }
    case "contact":
      return {
        msgKind: "contact",
        contactCard: {
          firstName: media.firstName,
          lastName: media.lastName || null,
          phoneNumber: media.phoneNumber,
          userId: media.userId ? String(media.userId) : null,
        },
      }
    default:
      return {
        msgKind: message.text ? "text" : "unsupported",
      }
  }
}

/**
 * Normalizes one MTProto `Message` into `TelegramPersonalMessagePayload`,
 * returning `null` for Saved Messages self-notes and service messages.
 */
export const toTelegramPersonalPayload = (
  message: Message,
  own: { userId: string; username?: string | null },
  resolvedReply?: Message | null,
): TelegramPersonalMessagePayload | null => {
  if (message.isService || message.action) {
    return null
  }
  const { chat, sender } = message
  const isUserChat = chat.type === "user"
  if (isUserChat && (chat.isSelf || String(chat.id) === own.userId)) {
    return null
  }

  let chatKind: TelegramPersonalChatKind
  let peerType: TelegramPersonalMessagePayload["peerType"]
  let threadType: TelegramPersonalMessagePayload["threadType"]
  let chatTitle: string | null = null
  let readOnly = false

  if (chat.type === "user") {
    threadType = "user"
    peerType = "user"
    chatKind = chat.isBot || String(chat.id) === "777000" ? "bot" : "dm"
    chatTitle = toUserDisplayName(chat)
  } else {
    const resolved = resolveChatKind(chat)
    if (!resolved) {
      return null
    }
    threadType = "group"
    chatKind = resolved
    peerType = resolved === "group" ? "chat" : "channel"
    chatTitle = chat.title
    if (resolved === "channel" && !chat.isCreator && !chat.isAdmin) {
      readOnly = true
    }
  }

  const fromSelf = message.isOutgoing
  let senderId: string | null = null
  let senderAccessHash: string | null = null
  let senderName: string | null = null
  let senderUsername: string | null = null
  let senderIsBot = false

  if (sender.type === "user") {
    senderId = String(sender.id)
    senderAccessHash = extractAccessHash(sender)
    senderName = toUserDisplayName(sender)
    senderUsername = sender.username ?? null
    senderIsBot = sender.isBot || senderId === "777000"
  } else {
    senderId = String(sender.id)
    senderAccessHash = extractAccessHash(sender)
    senderName = sender.title
    senderUsername = sender.username ?? null
  }

  const { msgKind, media, location, contactCard } = extractMediaAndKind(message)
  const mentions =
    threadType === "group"
      ? extractMentions(message, own.userId, own.username)
      : undefined
  const entities = extractTelegramEntities(message)
  const buttons = extractTelegramButtons(message)
  const viaBot = extractViaBot(message)
  const quote = extractQuote(message, resolvedReply)
  const editTs = message.editDate ? message.editDate.getTime() : undefined

  return {
    kind: "message",
    threadType,
    peerType,
    chatKind,
    threadId: String(chat.id),
    accessHash: extractAccessHash(chat),
    chatTitle,
    msgId: String(message.id),
    senderId: fromSelf ? own.userId : senderId,
    senderAccessHash,
    senderIsBot,
    ...(viaBot ? { viaBot } : {}),
    fromSelf,
    senderName,
    senderUsername,
    ts: message.date.getTime(),
    ...(editTs ? { editTs } : {}),
    msgKind,
    text: message.text || null,
    ...(mentions ? { mentions } : {}),
    ...(entities ? { entities } : {}),
    ...(buttons ? { buttons } : {}),
    ...(quote ? { quote } : {}),
    ...(media ? { media } : {}),
    ...(location ? { location } : {}),
    ...(contactCard ? { contactCard } : {}),
    groupedId: message.groupedIdUnique,
    ...(readOnly ? { readOnly } : {}),
  }
}

export const toTelegramGroupEventFromMemberUpdate = (
  update: ChatMemberUpdate,
): TelegramPersonalGroupEventPayload | null => {
  const chatKind = resolveChatKind(update.chat)
  if (!chatKind) {
    return null
  }
  let eventType: TelegramGroupEventTypeName | null = null
  if (update.type === "joined" || update.type === "added") {
    eventType = "join"
  } else if (update.type === "left") {
    eventType = "leave"
  } else if (update.type === "kicked") {
    eventType = "remove_member"
  }
  if (!eventType) {
    return null
  }
  const actorId = update.actor ? String(update.actor.id) : null
  const memberUser = update.user
  return {
    kind: "groupEvent",
    groupId: String(update.chat.id),
    accessHash: extractAccessHash(update.chat),
    chatKind,
    eventType,
    actorId,
    groupName: update.chat.title,
    ts: update.date.getTime(),
    updateMembers: [
      {
        uid: String(memberUser.id),
        displayName: toUserDisplayName(memberUser),
        username: memberUser.username ?? null,
      },
    ],
  }
}

export const toTelegramGroupEventFromMessage = (
  message: Message,
): TelegramPersonalGroupEventPayload | null => {
  if (message.chat.type !== "chat" || !message.action) {
    return null
  }
  const chatKind = resolveChatKind(message.chat)
  if (!chatKind) {
    return null
  }
  const actorId =
    message.sender.type === "user" ? String(message.sender.id) : null
  const actorName =
    message.sender.type === "user"
      ? toUserDisplayName(message.sender)
      : message.sender.title
  const base = {
    kind: "groupEvent" as const,
    groupId: String(message.chat.id),
    accessHash: extractAccessHash(message.chat),
    chatKind,
    actorId,
    groupName: message.chat.title,
    ts: message.date.getTime(),
  }

  switch (message.action.type) {
    case "title_changed":
      return {
        ...base,
        eventType: "update",
        groupName: message.action.title,
      }
    case "photo_changed":
    case "photo_deleted":
      return {
        ...base,
        eventType: "update_avatar",
      }
    case "user_joined_link":
    case "user_joined_approved":
      return {
        ...base,
        eventType: "join",
        ...(actorId
          ? {
              updateMembers: [
                { uid: actorId, displayName: actorName, username: null },
              ],
            }
          : {}),
      }
    case "users_added": {
      const addedUsers = message.action.users.map((uid) => {
        const user = message._peers.user(uid)
        return {
          uid: String(uid),
          displayName: rawUserDisplayName(user, uid),
          username: rawUsername(user),
        }
      })
      return {
        ...base,
        eventType: "join",
        updateMembers: addedUsers,
      }
    }
    case "user_left":
      return {
        ...base,
        eventType: "leave",
        ...(actorId
          ? {
              updateMembers: [
                { uid: actorId, displayName: actorName, username: null },
              ],
            }
          : {}),
      }
    case "user_removed": {
      const removedUid = message.action.user
      const removed = message._peers.user(removedUid)
      return {
        ...base,
        eventType: "remove_member",
        updateMembers: [
          {
            uid: String(removedUid),
            displayName: rawUserDisplayName(removed, removedUid),
            username: rawUsername(removed),
          },
        ],
      }
    }
    default:
      return null
  }
}
