import {
  type GroupEvent,
  GroupEventType,
  type Message,
  type TGroupEventBase,
  ThreadType,
} from "zca-js"
import {
  type ZaloGroupEventTypeName,
  type ZaloMentionPayload,
  type ZaloPersonalGroupEventPayload,
  type ZaloPersonalMessagePayload,
  type ZaloQuotePayload,
  zaloGroupEventTypes,
} from "../schema"

const toEpochMs = (value: unknown): number | null => {
  const parsed = typeof value === "string" ? Number(value) : value
  return typeof parsed === "number" && Number.isFinite(parsed) && parsed > 0
    ? Math.trunc(parsed)
    : null
}

const toMentions = (raw: unknown): ZaloMentionPayload[] | undefined => {
  if (!Array.isArray(raw) || raw.length === 0) {
    return undefined
  }
  const items: ZaloMentionPayload[] = []
  for (const item of raw) {
    if (!item || typeof item !== "object") {
      continue
    }
    const candidate = item as Record<string, unknown>
    const uid = candidate.uid !== undefined ? String(candidate.uid) : ""
    const pos = typeof candidate.pos === "number" ? candidate.pos : -1
    const len = typeof candidate.len === "number" ? candidate.len : -1
    if (!uid || pos < 0 || len < 0) {
      continue
    }
    items.push({
      uid,
      pos: Math.trunc(pos),
      len: Math.trunc(len),
      ...(candidate.type === 0 || candidate.type === 1
        ? { type: candidate.type }
        : {}),
    })
  }
  return items.length > 0 ? items : undefined
}

const toQuote = (raw: unknown): ZaloQuotePayload | undefined => {
  if (!raw || typeof raw !== "object") {
    return undefined
  }
  const quote = raw as Record<string, unknown>
  const msgId =
    quote.globalMsgId !== undefined && quote.globalMsgId !== null
      ? String(quote.globalMsgId)
      : quote.cliMsgId !== undefined && quote.cliMsgId !== null
        ? String(quote.cliMsgId)
        : ""
  if (!msgId) {
    return undefined
  }
  return {
    msgId,
    cliMsgId:
      quote.cliMsgId !== undefined && quote.cliMsgId !== null
        ? String(quote.cliMsgId)
        : null,
    senderId:
      quote.ownerId !== undefined && quote.ownerId !== null
        ? String(quote.ownerId)
        : null,
    senderName: typeof quote.fromD === "string" ? quote.fromD : null,
    text: typeof quote.msg === "string" ? quote.msg : null,
  }
}

/**
 * Turns a listener message into the job payload, or `null` for what the
 * channel does not handle: recalled messages and notes the owner sends to
 * their own "My Cloud" thread.
 */
export const toZaloPersonalPayload = (
  message: Message,
  ownUserId: string,
): ZaloPersonalMessagePayload | null => {
  if (
    message.type !== ThreadType.User &&
    message.type !== ThreadType.Group
  ) {
    return null
  }
  const isGroup = message.type === ThreadType.Group
  const { data } = message
  const threadId = String(message.threadId ?? "")
  if (!(threadId && data.msgId) || (!isGroup && threadId === ownUserId)) {
    return null
  }
  const rawSenderId =
    "uidFrom" in data && data.uidFrom !== undefined && data.uidFrom !== null
      ? String(data.uidFrom)
      : ""
  const senderId = isGroup
    ? message.isSelf
      ? ownUserId
      : rawSenderId || threadId
    : message.isSelf
      ? ownUserId
      : threadId
  const content =
    typeof data.content === "string" ||
    (data.content && typeof data.content === "object")
      ? (data.content as ZaloPersonalMessagePayload["content"])
      : null
  const mentions = isGroup && "mentions" in data ? toMentions(data.mentions) : undefined
  const quote = "quote" in data ? toQuote(data.quote) : undefined
  return {
    kind: "message",
    threadType: isGroup ? "group" : "user",
    msgId: String(data.msgId),
    cliMsgId: data.cliMsgId ? String(data.cliMsgId) : null,
    threadId,
    senderId,
    fromSelf: message.isSelf,
    senderName: typeof data.dName === "string" ? data.dName : null,
    ts: toEpochMs(data.ts),
    msgType: String(data.msgType ?? "webchat"),
    // A JSON round trip drops anything a job payload cannot carry.
    content: content === null ? null : JSON.parse(JSON.stringify(content)),
    ...(mentions ? { mentions } : {}),
    ...(quote ? { quote } : {}),
  }
}

const SUPPORTED_GROUP_EVENTS = new Set<string>(zaloGroupEventTypes.options)

/**
 * Turns a Zalo `group_event` into a normalized payload for member/name/avatar
 * sync and system-message rendering, or `null` for unsupported internal events.
 */
export const toZaloPersonalGroupEventPayload = (
  event: GroupEvent,
): ZaloPersonalGroupEventPayload | null => {
  if (!SUPPORTED_GROUP_EVENTS.has(event.type)) {
    return null
  }
  const base = event.data as Partial<TGroupEventBase> | undefined
  const groupId = String(base?.groupId ?? event.threadId ?? "")
  if (!groupId) {
    return null
  }
  const members = Array.isArray(base?.updateMembers)
    ? base.updateMembers
        .filter((member) => member?.id)
        .map((member) => ({
          uid: String(member.id),
          displayName: member.dName || String(member.id),
          avatar: member.avatar || member.avatar_25 || null,
        }))
    : undefined
  const actorId = base?.sourceId ?? base?.creatorId ?? null
  return {
    kind: "groupEvent",
    groupId,
    eventType: event.type as ZaloGroupEventTypeName,
    actorId: actorId ? String(actorId) : null,
    groupName: typeof base?.groupName === "string" ? base.groupName : null,
    avatar:
      typeof base?.fullAvt === "string" && base.fullAvt
        ? base.fullAvt
        : typeof base?.avt === "string" && base.avt
          ? base.avt
          : null,
    ts: toEpochMs(base?.time),
    ...(members && members.length > 0 ? { updateMembers: members } : {}),
  }
}

export { GroupEventType }
