"use client"

import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@chatbotx.io/ui/components/ui/avatar"
import { cn } from "@chatbotx.io/ui/lib/utils"
import { useQuery } from "@tanstack/react-query"
import { useTranslations } from "next-intl"
import { orpc } from "@/lib/orpc/query"

export type TrackedGroupMention = {
  uid: string
  displayName: string
  label: string
}

export type ResolvedGroupMention = {
  uid: string
  pos: number
  len: number
  type: number
}

export type ActiveMentionQuery = {
  atIndex: number
  query: string
}

export type GroupMentionMemberOption = {
  id: string
  externalUserId: string
  displayName: string
  zaloName: string | null
  avatar: string | null
  role: "owner" | "admin" | "member"
}

const WHITESPACE_CHAR_RE = /\s/
const NEWLINE_CHAR_RE = /[\n\r]/

export function extractActiveMentionQuery(
  text: string,
  cursorPosition: number,
): ActiveMentionQuery | null {
  if (cursorPosition <= 0 || cursorPosition > text.length) {
    return null
  }
  const beforeCursor = text.slice(0, cursorPosition)
  const atIndex = beforeCursor.lastIndexOf("@")
  if (atIndex === -1) {
    return null
  }
  if (
    atIndex > 0 &&
    !WHITESPACE_CHAR_RE.test(beforeCursor[atIndex - 1] ?? "")
  ) {
    return null
  }
  const query = beforeCursor.slice(atIndex + 1)
  if (NEWLINE_CHAR_RE.test(query) || query.length > 40) {
    return null
  }
  return { atIndex, query }
}

/**
 * Recomputes non-overlapping UTF-16 `pos`/`len` mention spans against the final
 * message string right before submit, dropping any mention whose `@DisplayName`
 * label was edited or deleted by the user.
 */
export function buildGroupMentionsFromText(
  text: string,
  tracked: readonly TrackedGroupMention[],
): ResolvedGroupMention[] {
  if (!text || tracked.length === 0) {
    return []
  }

  const usedRanges: Array<{ start: number; end: number }> = []
  const resolved: ResolvedGroupMention[] = []

  for (const entry of tracked) {
    let searchFrom = 0
    while (searchFrom < text.length) {
      const idx = text.indexOf(entry.label, searchFrom)
      if (idx === -1) {
        break
      }
      const end = idx + entry.label.length
      const overlaps = usedRanges.some(
        (range) => idx < range.end && end > range.start,
      )
      if (!overlaps) {
        usedRanges.push({ start: idx, end })
        resolved.push({
          uid: entry.uid,
          pos: idx,
          len: entry.label.length,
          type: 0,
        })
        break
      }
      searchFrom = idx + 1
    }
  }

  return resolved.sort((a, b) => a.pos - b.pos)
}

export function useGroupMentionOptions(props: {
  workspaceId: string
  groupId: string | null | undefined
  query: string | null
}): GroupMentionMemberOption[] {
  const membersQuery = useQuery({
    ...orpc.channelGroupsAPI.listMembers.queryOptions({
      input: {
        workspaceId: props.workspaceId,
        id: props.groupId ?? "",
        limit: 100,
      },
    }),
    enabled: Boolean(
      props.workspaceId && props.groupId && props.query !== null,
    ),
  })

  if (props.query === null) {
    return []
  }
  const normalizedQuery = props.query.trim().toLowerCase()
  return (membersQuery.data?.members ?? [])
    .filter((member) => {
      if (!normalizedQuery) {
        return true
      }
      return (
        member.displayName.toLowerCase().includes(normalizedQuery) ||
        (member.zaloName?.toLowerCase().includes(normalizedQuery) ?? false)
      )
    })
    .slice(0, 8)
}

export function GroupMentionPopover({
  members,
  activeIndex,
  onSelect,
}: {
  members: readonly GroupMentionMemberOption[]
  activeIndex: number
  onSelect: (member: { externalUserId: string; displayName: string }) => void
}) {
  const t = useTranslations("channelGroups")

  if (members.length === 0) {
    return null
  }

  return (
    <div
      aria-label={t("mentionHint")}
      className="absolute bottom-full left-2.5 z-30 mb-1.5 w-72 overflow-hidden rounded-lg border bg-popover p-1 shadow-lg"
      role="listbox"
    >
      <div className="px-2 py-1 font-medium text-muted-foreground text-xs">
        {t("mentionHint")}
      </div>
      {members.map((member, index) => (
        <button
          className={cn(
            "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-start text-sm hover:bg-accent",
            index === activeIndex % members.length && "bg-accent",
          )}
          key={member.id}
          onClick={() =>
            onSelect({
              externalUserId: member.externalUserId,
              displayName: member.displayName,
            })
          }
          onMouseDown={(event) => {
            event.preventDefault()
          }}
          role="option"
          type="button"
        >
          <Avatar className="size-6 shrink-0">
            <AvatarImage
              alt={member.displayName}
              src={member.avatar ?? undefined}
            />
            <AvatarFallback className="text-[10px]">
              {member.displayName.slice(0, 2).toUpperCase()}
            </AvatarFallback>
          </Avatar>
          <span className="min-w-0 flex-1 truncate">{member.displayName}</span>
          {member.role !== "member" && (
            <span className="shrink-0 text-muted-foreground text-xs">
              {member.role === "owner" ? t("ownerRole") : t("adminRole")}
            </span>
          )}
        </button>
      ))}
    </div>
  )
}
