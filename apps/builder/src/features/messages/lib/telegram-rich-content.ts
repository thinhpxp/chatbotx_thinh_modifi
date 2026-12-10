/**
 * Pure parsers and UTF-16 segment builders for Telegram MTProto rich message
 * attributes (`telegramEntities`, `telegramButtons`, `senderIsBot`, `viaBot`,
 * `telegramEdited`).
 *
 * Pure TypeScript with no Node imports so it can execute safely in browser
 * components and Edge bundles.
 */

export type TelegramRichEntityKind =
  | "text_link"
  | "url"
  | "email"
  | "phone_number"
  | "bold"
  | "italic"
  | "underline"
  | "strikethrough"
  | "spoiler"
  | "code"
  | "pre"
  | "blockquote"
  | "bot_command"
  | "hashtag"
  | "cashtag"
  | "mention"
  | "text_mention"

export type TelegramRichEntity = {
  kind: TelegramRichEntityKind
  offset: number
  length: number
  url?: string
  userId?: string
  language?: string
  collapsible?: boolean
}

export type TelegramRichButtonKind =
  | "url"
  | "webview"
  | "url_auth"
  | "callback"
  | "copy"
  | "switch_inline"
  | "game"
  | "pay"
  | "disabled"
  | "reply_text"
  | "reply_request"

export type TelegramRichButtonVariant = "primary" | "danger" | "success"

export type TelegramRichButton = {
  text: string
  kind: TelegramRichButtonKind
  url?: string
  callbackData?: string
  copyText?: string
  query?: string
  requiresPassword?: boolean
  variant?: TelegramRichButtonVariant
}

export type TelegramRichMarkup = {
  markupType: "inline" | "reply"
  rows: TelegramRichButton[][]
}

export type TelegramViaBotMeta = {
  id: string
  displayName: string
  username: string | null
}

export type TelegramBotMeta = {
  senderIsBot: boolean
  viaBot: TelegramViaBotMeta | null
  chatKind: string | null
  isEdited: boolean
}

export type TelegramQuoteMediaKind =
  | "photo"
  | "gif"
  | "video"
  | "voice"
  | "audio"
  | "file"
  | "sticker"

export type TelegramQuoteMeta = {
  msgId: string | null
  senderId: string | null
  senderName: string | null
  text: string | null
  entities: TelegramRichEntity[]
  mediaKind: TelegramQuoteMediaKind | null
  thumbnailUrl: string | null
  isQuote: boolean
}

const VALID_QUOTE_MEDIA_KINDS = new Set<string>([
  "photo",
  "gif",
  "video",
  "voice",
  "audio",
  "file",
  "sticker",
])
const QUOTE_ENTITY_MAX_ITEMS = 64
const LEADING_DIGITS_RE = /^\d+$/

export type TelegramMentionSpan = {
  uid: string
  pos: number
  len: number
}

export type TelegramRenderedSlice = {
  key: string
  text: string
  href: string | null
  bold: boolean
  italic: boolean
  underline: boolean
  strikethrough: boolean
  code: boolean
  spoiler: boolean
  botCommand: boolean
  hashtag: boolean
  mentionUid: string | null
}

export type TelegramRenderedBlock = {
  key: string
  blockType: "inline" | "blockquote" | "pre"
  language?: string
  slices: TelegramRenderedSlice[]
}

const VALID_ENTITY_KINDS = new Set<string>([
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

const VALID_BUTTON_KINDS = new Set<string>([
  "url",
  "webview",
  "url_auth",
  "callback",
  "copy",
  "switch_inline",
  "game",
  "pay",
  "disabled",
  "reply_text",
  "reply_request",
])

const SAFE_LINK_PROTOCOLS = new Set([
  "http:",
  "https:",
  "tg:",
  "mailto:",
  "tel:",
])
const BARE_WEB_HOST_RE = /^(?:www\.|t\.me\/)/i
const FALLBACK_URL_OR_CMD_RE =
  /(https?:\/\/[^\s<>()]+|t\.me\/[^\s<>()]+|(?:^|(?<=\s))\/[A-Za-z][A-Za-z0-9_]{0,31}(?:@[A-Za-z0-9_]+)?(?=$|[\s.,!?:;)]))/g
const TRAILING_PUNCT_RE = /[.,!?;:)'"]+$/

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" ? (value as Record<string, unknown>) : null

export const toSafeTelegramHref = (
  raw: string | null | undefined,
): string | null => {
  if (!raw) {
    return null
  }
  const trimmed = raw.trim()
  if (!trimmed) {
    return null
  }
  const candidate = BARE_WEB_HOST_RE.test(trimmed)
    ? `https://${trimmed}`
    : trimmed
  try {
    const parsed = new URL(candidate)
    return SAFE_LINK_PROTOCOLS.has(parsed.protocol) ? candidate : null
  } catch {
    return null
  }
}

export function parseTelegramEntities(
  contentAttributes: unknown,
): TelegramRichEntity[] {
  const raw = asRecord(contentAttributes)?.telegramEntities
  if (!Array.isArray(raw)) {
    return []
  }
  const parsed: TelegramRichEntity[] = []
  for (const entry of raw) {
    const item = asRecord(entry)
    if (
      !item ||
      typeof item.kind !== "string" ||
      !VALID_ENTITY_KINDS.has(item.kind) ||
      typeof item.offset !== "number" ||
      typeof item.length !== "number" ||
      !Number.isInteger(item.offset) ||
      !Number.isInteger(item.length) ||
      item.offset < 0 ||
      item.length <= 0
    ) {
      continue
    }
    const entity: TelegramRichEntity = {
      kind: item.kind as TelegramRichEntityKind,
      offset: item.offset,
      length: item.length,
    }
    if (typeof item.url === "string") {
      const safe = toSafeTelegramHref(item.url)
      if (entity.kind === "text_link" && !safe) {
        continue
      }
      if (safe) {
        entity.url = safe
      }
    }
    if (typeof item.userId === "string") {
      entity.userId = item.userId
    }
    if (typeof item.language === "string") {
      entity.language = item.language
    }
    if (typeof item.collapsible === "boolean") {
      entity.collapsible = item.collapsible
    }
    parsed.push(entity)
  }
  return parsed
}

const parseButtonItem = (raw: unknown): TelegramRichButton | null => {
  const item = asRecord(raw)
  if (
    !item ||
    typeof item.text !== "string" ||
    !item.text.trim() ||
    typeof item.kind !== "string" ||
    !VALID_BUTTON_KINDS.has(item.kind)
  ) {
    return null
  }
  const btn: TelegramRichButton = {
    text: item.text,
    kind: item.kind as TelegramRichButtonKind,
  }
  if (typeof item.url === "string") {
    const safe = toSafeTelegramHref(item.url)
    if (safe) {
      btn.url = safe
    }
  }
  if (typeof item.callbackData === "string") {
    btn.callbackData = item.callbackData
  }
  if (typeof item.copyText === "string") {
    btn.copyText = item.copyText
  }
  if (typeof item.query === "string") {
    btn.query = item.query
  }
  if (typeof item.requiresPassword === "boolean") {
    btn.requiresPassword = item.requiresPassword
  }
  if (
    item.variant === "primary" ||
    item.variant === "danger" ||
    item.variant === "success"
  ) {
    btn.variant = item.variant
  }
  return btn
}

export function parseTelegramButtons(
  contentAttributes: unknown,
): TelegramRichMarkup | null {
  const raw = asRecord(asRecord(contentAttributes)?.telegramButtons)
  if (!(raw && Array.isArray(raw.rows))) {
    return null
  }
  const markupType = raw.markupType === "reply" ? "reply" : "inline"
  const rows: TelegramRichButton[][] = []
  for (const row of raw.rows) {
    if (!Array.isArray(row)) {
      continue
    }
    const items = row
      .map(parseButtonItem)
      .filter((item): item is TelegramRichButton => item !== null)
    if (items.length > 0) {
      rows.push(items)
    }
  }
  return rows.length > 0 ? { markupType, rows } : null
}

export function parseTelegramQuoteMeta(
  contentAttributes: unknown,
): TelegramQuoteMeta | null {
  const raw = asRecord(asRecord(contentAttributes)?.quote)
  if (!raw) {
    return null
  }
  const msgId =
    typeof raw.msgId === "string" && raw.msgId.trim() ? raw.msgId.trim() : null
  const senderId =
    typeof raw.senderId === "string" && raw.senderId.trim()
      ? raw.senderId.trim()
      : null
  const senderName =
    typeof raw.senderName === "string" && raw.senderName.trim()
      ? raw.senderName.trim()
      : null
  const text = typeof raw.text === "string" && raw.text.trim() ? raw.text : null
  if (!(senderName || text || msgId)) {
    return null
  }
  const mediaKind =
    typeof raw.mediaKind === "string" &&
    VALID_QUOTE_MEDIA_KINDS.has(raw.mediaKind)
      ? (raw.mediaKind as TelegramQuoteMediaKind)
      : null
  const entities = Array.isArray(raw.entities)
    ? parseTelegramEntities({
        telegramEntities: raw.entities.slice(0, QUOTE_ENTITY_MAX_ITEMS),
      })
    : []
  return {
    msgId,
    senderId,
    senderName,
    text,
    entities,
    mediaKind,
    thumbnailUrl: null,
    isQuote: raw.isQuote === true,
  }
}

/** Extracts trailing numeric message id from `Message.sourceId` (e.g. `group:-100123:45` -> `45`). */
export function extractMessageSourceMsgId(
  sourceId: string | null | undefined,
): string | null {
  if (!sourceId) {
    return null
  }
  const sep = sourceId.lastIndexOf(":")
  const tail = sep >= 0 ? sourceId.slice(sep + 1) : sourceId
  return LEADING_DIGITS_RE.test(tail) ? tail : null
}

type QuoteLookupMessage = {
  messageType?: string
  text?: string | null
  contentAttributes?: unknown
  contact?: {
    firstName?: string | null
    lastName?: string | null
    sourceUsername?: string | null
  } | null
  attachments?: ReadonlyArray<{
    fileType?: string | null
    mimeType?: string | null
    url?: string | null
    path?: string | null
    name?: string | null
  }> | null
}

const attachmentMediaKind = (
  att: NonNullable<QuoteLookupMessage["attachments"]>[number] | undefined,
): TelegramQuoteMediaKind | null => {
  if (!att?.fileType) {
    return null
  }
  if (att.fileType === "image") {
    return att.mimeType === "image/webp" ? "sticker" : "photo"
  }
  if (
    att.fileType === "gif" ||
    att.fileType === "video" ||
    att.fileType === "audio" ||
    att.fileType === "file"
  ) {
    return att.fileType
  }
  return "file"
}

export function resolveQuoteFromMessage(
  quote: TelegramQuoteMeta,
  target: QuoteLookupMessage | null | undefined,
  youLabel: string,
): TelegramQuoteMeta {
  if (!target) {
    return quote
  }
  const attrs = asRecord(target.contentAttributes)
  const groupSender = asRecord(attrs?.groupSender)
  const contactName = [target.contact?.firstName, target.contact?.lastName]
    .filter((part): part is string => Boolean(part?.trim()))
    .join(" ")
    .trim()

  let senderName = quote.senderName
  if (!senderName) {
    if (
      typeof groupSender?.displayName === "string" &&
      groupSender.displayName.trim()
    ) {
      senderName = groupSender.displayName.trim()
    } else if (target.messageType === "outgoing") {
      senderName = youLabel
    } else if (contactName) {
      senderName = contactName
    } else if (target.contact?.sourceUsername) {
      senderName = `@${target.contact.sourceUsername}`
    }
  }

  let text = quote.text
  let entities = quote.entities
  if (!text && target.text?.trim()) {
    text = target.text
    if (entities.length === 0) {
      const targetEntities = parseTelegramEntities(attrs)
      entities =
        targetEntities.length > 0
          ? targetEntities
          : detectFallbackTelegramEntities(target.text)
    }
  }

  const firstAttachment = target.attachments?.[0]
  const mediaKind = quote.mediaKind ?? attachmentMediaKind(firstAttachment)
  const thumbnailUrl =
    quote.thumbnailUrl ??
    (firstAttachment &&
    (firstAttachment.fileType === "image" || firstAttachment.fileType === "gif")
      ? (firstAttachment.url ?? null)
      : null)

  return {
    ...quote,
    senderName,
    text,
    entities,
    mediaKind,
    thumbnailUrl,
  }
}

export function parseTelegramBotMeta(
  contentAttributes: unknown,
): TelegramBotMeta {
  const attrs = asRecord(contentAttributes)
  const chatKind = typeof attrs?.chatKind === "string" ? attrs.chatKind : null
  const senderIsBot =
    attrs?.senderIsBot === true ||
    (attrs?.senderIsBot !== false && chatKind === "bot")
  const rawVia = asRecord(attrs?.viaBot)
  const viaBot =
    rawVia &&
    typeof rawVia.id === "string" &&
    typeof rawVia.displayName === "string"
      ? {
          id: rawVia.id,
          displayName: rawVia.displayName,
          username:
            typeof rawVia.username === "string" ? rawVia.username : null,
        }
      : null
  return {
    senderIsBot,
    viaBot,
    chatKind,
    isEdited: attrs?.telegramEdited === true,
  }
}

/**
 * Fallback scanner for previously synced Telegram messages that have plain
 * text without stored `telegramEntities`. Detects http(s)/t.me links and
 * slash `/bot_commands`.
 */
export function detectFallbackTelegramEntities(
  text: string,
): TelegramRichEntity[] {
  if (!text) {
    return []
  }
  const detected: TelegramRichEntity[] = []
  const matches = text.matchAll(FALLBACK_URL_OR_CMD_RE)
  for (const match of matches) {
    const raw = match[0]
    const index = match.index
    if (index === undefined) {
      continue
    }
    if (raw.startsWith("/")) {
      detected.push({
        kind: "bot_command",
        offset: index,
        length: raw.length,
      })
      continue
    }
    const clean = raw.replace(TRAILING_PUNCT_RE, "")
    const href = toSafeTelegramHref(clean)
    if (clean && href) {
      detected.push({
        kind: "url",
        offset: index,
        length: clean.length,
        url: href,
      })
    }
  }
  return detected
}

const resolveEntityHref = (
  entity: TelegramRichEntity,
  sliceText: string,
): string | null => {
  switch (entity.kind) {
    case "text_link":
      return toSafeTelegramHref(entity.url)
    case "url":
      return toSafeTelegramHref(entity.url ?? sliceText)
    case "email":
      return toSafeTelegramHref(`mailto:${sliceText.trim()}`)
    case "phone_number": {
      const normalized = sliceText.trim().replaceAll(" ", "")
      return normalized ? `tel:${normalized}` : null
    }
    default:
      return null
  }
}

export function buildTelegramRenderedBlocks(
  text: string,
  entities: readonly TelegramRichEntity[],
  mentions: readonly TelegramMentionSpan[] = [],
): TelegramRenderedBlock[] {
  if (!text) {
    return []
  }
  const len = text.length
  const validEntities = entities.filter(
    (e) => e.offset >= 0 && e.length > 0 && e.offset + e.length <= len,
  )
  const validMentions = mentions.filter(
    (m) => m.pos >= 0 && m.len > 0 && m.pos + m.len <= len,
  )

  const boundarySet = new Set<number>([0, len])
  for (const entity of validEntities) {
    boundarySet.add(entity.offset)
    boundarySet.add(entity.offset + entity.length)
  }
  for (const mention of validMentions) {
    boundarySet.add(mention.pos)
    boundarySet.add(mention.pos + mention.len)
  }
  const boundaries = [...boundarySet].sort((a, b) => a - b)

  const blocks: TelegramRenderedBlock[] = []
  let currentBlock: TelegramRenderedBlock | null = null

  for (let i = 0; i < boundaries.length - 1; i += 1) {
    const start = boundaries[i]
    const end = boundaries[i + 1]
    if (start === undefined || end === undefined || end <= start) {
      continue
    }
    const sliceText = text.slice(start, end)
    const activeEntities = validEntities.filter(
      (e) => e.offset <= start && e.offset + e.length >= end,
    )
    const activeMention = validMentions.find(
      (m) => m.pos <= start && m.pos + m.len >= end,
    )

    let blockType: TelegramRenderedBlock["blockType"] = "inline"
    let language: string | undefined
    let href: string | null = null
    let bold = false
    let italic = false
    let underline = false
    let strikethrough = false
    let code = false
    let spoiler = false
    let botCommand = false
    let hashtag = false
    let mentionUid: string | null = activeMention?.uid ?? null

    for (const entity of activeEntities) {
      switch (entity.kind) {
        case "pre":
          blockType = "pre"
          if (entity.language && !language) {
            language = entity.language
          }
          break
        case "blockquote":
          if (blockType === "inline") {
            blockType = "blockquote"
          }
          break
        case "text_link":
        case "url":
        case "email":
        case "phone_number": {
          const fullEntitySlice = text.slice(
            entity.offset,
            entity.offset + entity.length,
          )
          const resolved = resolveEntityHref(entity, fullEntitySlice)
          if (resolved) {
            href = resolved
          }
          break
        }
        case "bold":
          bold = true
          break
        case "italic":
          italic = true
          break
        case "underline":
          underline = true
          break
        case "strikethrough":
          strikethrough = true
          break
        case "code":
          code = true
          break
        case "spoiler":
          spoiler = true
          break
        case "bot_command":
          botCommand = true
          break
        case "hashtag":
        case "cashtag":
          hashtag = true
          break
        case "text_mention":
          if (entity.userId && !mentionUid) {
            mentionUid = entity.userId
          }
          break
        case "mention":
          if (!mentionUid) {
            mentionUid = text.slice(
              entity.offset,
              entity.offset + entity.length,
            )
          }
          break
        default:
          break
      }
    }

    const slice: TelegramRenderedSlice = {
      key: `s-${start}-${end}`,
      text: sliceText,
      href,
      bold,
      italic,
      underline,
      strikethrough,
      code,
      spoiler,
      botCommand,
      hashtag,
      mentionUid,
    }

    if (
      currentBlock &&
      currentBlock.blockType === blockType &&
      currentBlock.language === language
    ) {
      currentBlock.slices.push(slice)
    } else {
      currentBlock = {
        key: `b-${start}-${blockType}`,
        blockType,
        ...(language ? { language } : {}),
        slices: [slice],
      }
      blocks.push(currentBlock)
    }
  }

  return blocks
}
