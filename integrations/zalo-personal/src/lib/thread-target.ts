import { ThreadType } from "zca-js"

export const ZALO_GROUP_SOURCE_PREFIX = "group:"

export const isZaloGroupSourceId = (
  sourceId: string | null | undefined,
): boolean => Boolean(sourceId?.startsWith(ZALO_GROUP_SOURCE_PREFIX))

export const buildZaloGroupSourceId = (groupId: string): string =>
  `${ZALO_GROUP_SOURCE_PREFIX}${groupId}`

export const parseZaloThreadTarget = (
  sourceId: string,
): { threadId: string; threadType: ThreadType } => {
  if (sourceId.startsWith(ZALO_GROUP_SOURCE_PREFIX)) {
    return {
      threadId: sourceId.slice(ZALO_GROUP_SOURCE_PREFIX.length),
      threadType: ThreadType.Group,
    }
  }
  return {
    threadId: sourceId,
    threadType: ThreadType.User,
  }
}
