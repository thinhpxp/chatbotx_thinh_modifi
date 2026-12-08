"use client"

import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@chatbotx.io/ui/components/ui/avatar"
import { Badge } from "@chatbotx.io/ui/components/ui/badge"
import { Button } from "@chatbotx.io/ui/components/ui/button"
import { Input } from "@chatbotx.io/ui/components/ui/input"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import {
  ExternalLinkIcon,
  Loader2Icon,
  RefreshCwIcon,
  SearchIcon,
  UserPlusIcon,
} from "lucide-react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { useState } from "react"
import { toast } from "sonner"
import { orpc } from "@/lib/orpc/query"
import type { ChannelGroupMemberResource } from "../schema/resource"

export function GroupMembersList({
  workspaceId,
  groupId,
}: {
  workspaceId: string
  groupId: string
}) {
  const t = useTranslations("channelGroups")
  const queryClient = useQueryClient()
  const [search, setSearch] = useState("")

  const membersQuery = useQuery(
    orpc.channelGroupsAPI.listMembers.queryOptions({
      input: {
        workspaceId,
        id: groupId,
        search: search.trim() || undefined,
        limit: 100,
      },
    }),
  )

  const syncMutation = useMutation(
    orpc.channelGroupsAPI.syncMembers.mutationOptions({
      onSuccess: async (result) => {
        toast.success(
          t("syncedMembersSuccess", { count: result.syncedMembers }),
        )
        await Promise.all([
          queryClient.invalidateQueries({
            queryKey: orpc.channelGroupsAPI.listMembers.key(),
          }),
          queryClient.invalidateQueries({
            queryKey: orpc.channelGroupsAPI.get.key({
              input: { workspaceId, id: groupId },
            }),
          }),
        ])
      },
      onError: () => {
        toast.error(t("syncMembersError"))
      },
    }),
  )

  const promoteMutation = useMutation(
    orpc.channelGroupsAPI.promoteMember.mutationOptions({
      onSuccess: async () => {
        toast.success(t("contactSaved"))
        await queryClient.invalidateQueries({
          queryKey: orpc.channelGroupsAPI.listMembers.key(),
        })
      },
      onError: (error) => {
        toast.error(error.message || t("syncMembersError"))
      },
    }),
  )

  const members = membersQuery.data?.members ?? []
  const total = membersQuery.data?.total ?? 0

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium text-sm">
          {t("membersTitle")} ({total})
        </span>
        <Button
          disabled={syncMutation.isPending}
          onClick={() => syncMutation.mutate({ workspaceId, id: groupId })}
          size="sm"
          type="button"
          variant="outline"
        >
          {syncMutation.isPending ? (
            <Loader2Icon className="size-3.5 animate-spin" />
          ) : (
            <RefreshCwIcon className="size-3.5" />
          )}
          {t("syncMembers")}
        </Button>
      </div>

      <div className="relative">
        <SearchIcon className="pointer-events-none absolute top-2.5 left-2.5 size-3.5 text-muted-foreground" />
        <Input
          className="h-8 pl-8 text-xs"
          onChange={(event) => setSearch(event.target.value)}
          placeholder={t("searchMembersPlaceholder")}
          value={search}
        />
      </div>

      {membersQuery.isLoading && (
        <div className="flex items-center justify-center py-4 text-muted-foreground">
          <Loader2Icon className="size-4 animate-spin" />
        </div>
      )}
      {!membersQuery.isLoading && members.length === 0 && (
        <p className="py-3 text-center text-muted-foreground text-xs">
          {t("noMembers")}
        </p>
      )}
      {!membersQuery.isLoading && members.length > 0 && (
        <div className="flex max-h-96 flex-col gap-2 overflow-y-auto pr-1">
          {members.map((member) => (
            <MemberRow
              key={member.id}
              member={member}
              onPromote={() =>
                promoteMutation.mutate({
                  workspaceId,
                  id: groupId,
                  memberId: member.id,
                })
              }
              promotePending={
                promoteMutation.isPending &&
                promoteMutation.variables?.memberId === member.id
              }
              workspaceId={workspaceId}
            />
          ))}
        </div>
      )}
    </div>
  )
}

function MemberRow({
  member,
  workspaceId,
  onPromote,
  promotePending,
}: {
  member: ChannelGroupMemberResource
  workspaceId: string
  onPromote: () => void
  promotePending: boolean
}) {
  const t = useTranslations("channelGroups")

  return (
    <div className="flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2">
      <div className="flex min-w-0 items-center gap-2">
        <Avatar className="size-7 shrink-0">
          <AvatarImage
            alt={member.displayName}
            src={member.avatar ?? undefined}
          />
          <AvatarFallback className="text-[10px]">
            {member.displayName.slice(0, 2).toUpperCase()}
          </AvatarFallback>
        </Avatar>
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="truncate font-medium text-xs">
              {member.displayName}
            </span>
            {member.role !== "member" && (
              <Badge className="h-4 px-1 text-[10px]" variant="secondary">
                {member.role === "owner" ? t("ownerRole") : t("adminRole")}
              </Badge>
            )}
          </div>
          {member.linkedContactId && (
            <span className="text-[10px] text-emerald-600 dark:text-emerald-400">
              {t("linkedContactBadge")}
            </span>
          )}
        </div>
      </div>

      {member.linkedContactId ? (
        <Link
          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border px-2 text-xs hover:bg-accent"
          href={`/space/${workspaceId}/contacts?contactId=${member.linkedContactId}`}
        >
          <span>{t("openContact")}</span>
          <ExternalLinkIcon className="size-3" />
        </Link>
      ) : (
        <Button
          className="h-7 shrink-0 px-2 text-xs"
          disabled={promotePending}
          onClick={onPromote}
          size="sm"
          type="button"
          variant="ghost"
        >
          {promotePending ? (
            <Loader2Icon className="size-3.5 animate-spin" />
          ) : (
            <UserPlusIcon className="size-3.5" />
          )}
          <span>{t("saveAsContact")}</span>
        </Button>
      )}
    </div>
  )
}
