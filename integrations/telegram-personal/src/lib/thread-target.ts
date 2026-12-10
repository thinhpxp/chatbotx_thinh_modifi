export const TELEGRAM_GROUP_SOURCE_PREFIX = "group:"
const NUMERIC_MSG_ID_RE = /^\d+$/

export const isTelegramGroupSourceId = (
  sourceId: string | null | undefined,
): boolean => Boolean(sourceId?.startsWith(TELEGRAM_GROUP_SOURCE_PREFIX))

export const buildTelegramGroupSourceId = (groupId: string): string =>
  `${TELEGRAM_GROUP_SOURCE_PREFIX}${groupId}`

export const parseTelegramThreadTarget = (
  sourceId: string,
): { threadId: string; isGroup: boolean } => {
  if (sourceId.startsWith(TELEGRAM_GROUP_SOURCE_PREFIX)) {
    return {
      threadId: sourceId.slice(TELEGRAM_GROUP_SOURCE_PREFIX.length),
      isGroup: true,
    }
  }
  return {
    threadId: sourceId,
    isGroup: false,
  }
}

/**
 * Telegram message IDs are unique per dialog (or per channel for supergroups),
 * never globally across the account. Prefixing with the normalized thread
 * sourceId guarantees `Message.sourceId` uniqueness within the inbox.
 */
export const buildTelegramMessageSourceId = (
  threadSourceId: string,
  msgId: string,
): string => `${threadSourceId}:${msgId}`

/** Splits `Message.sourceId` (`<threadSourceId>:<msgId>`) back into thread and msgId. */
export const parseTelegramMessageSourceId = (
  sourceId: string | null | undefined,
): { threadId: string; isGroup: boolean; msgId: string } | null => {
  if (!sourceId) {
    return null
  }
  const sep = sourceId.lastIndexOf(":")
  if (sep <= 0 || sep >= sourceId.length - 1) {
    return null
  }
  const threadSourceId = sourceId.slice(0, sep)
  const msgId = sourceId.slice(sep + 1)
  if (!NUMERIC_MSG_ID_RE.test(msgId)) {
    return null
  }
  const { threadId, isGroup } = parseTelegramThreadTarget(threadSourceId)
  if (!threadId) {
    return null
  }
  return { threadId, isGroup, msgId }
}
