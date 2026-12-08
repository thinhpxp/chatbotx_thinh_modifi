"use client"

import type { GroupAiTriggerMode } from "@chatbotx.io/database/partials"
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@chatbotx.io/ui/components/ui/avatar"
import { Badge } from "@chatbotx.io/ui/components/ui/badge"
import { Label } from "@chatbotx.io/ui/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@chatbotx.io/ui/components/ui/select"
import { Switch } from "@chatbotx.io/ui/components/ui/switch"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { UsersRoundIcon } from "lucide-react"
import { useTranslations } from "next-intl"
import { toast } from "sonner"
import { useChatStore } from "@/features/chat/store/chat-store-provider"
import type { ConversationResource } from "@/features/conversations/schema/resource"
import { orpc } from "@/lib/orpc/query"
import { GroupMembersList } from "./group-members-list"

export function ChannelGroupInboxPanel({
  workspaceId,
  conversation,
}: {
  workspaceId: string
  conversation: ConversationResource & {
    group?: {
      id: string
      sourceId: string
      name: string
      avatar: string | null
      memberCount: number
      aiTriggerMode: GroupAiTriggerMode
      aiTriggerPrefixes: string[] | null
      isAllowed: boolean
    } | null
  }
}) {
  const t = useTranslations("channelGroups")
  const queryClient = useQueryClient()
  const updateConversation = useChatStore((state) => state.updateConversation)
  const groupId = conversation.group?.id ?? conversation.groupId

  const groupQuery = useQuery({
    ...orpc.channelGroupsAPI.get.queryOptions({
      input: { workspaceId, id: groupId ?? "" },
    }),
    enabled: Boolean(groupId),
  })

  const group = groupQuery.data ?? conversation.group

  const updateMutation = useMutation(
    orpc.channelGroupsAPI.update.mutationOptions({
      onSuccess: async (updated) => {
        toast.success(t("aiTriggerSaved"))
        updateConversation(conversation.id, {
          group: {
            id: updated.id,
            sourceId: updated.sourceId,
            name: updated.name,
            avatar: updated.avatar,
            memberCount: updated.memberCount,
            aiTriggerMode: updated.aiTriggerMode,
            aiTriggerPrefixes: updated.aiTriggerPrefixes,
            isAllowed: updated.isAllowed,
          },
        } as Partial<ConversationResource>)
        await Promise.all([
          queryClient.invalidateQueries({
            queryKey: orpc.channelGroupsAPI.get.key({
              input: { workspaceId, id: updated.id },
            }),
          }),
          queryClient.invalidateQueries({
            queryKey: orpc.channelGroupsAPI.list.key(),
          }),
        ])
      },
      onError: (error) => {
        toast.error(error.message || t("syncMembersError"))
      },
    }),
  )

  if (!(groupId && group)) {
    return null
  }

  return (
    <div className="flex w-full flex-col gap-4 p-3">
      <div className="flex items-center gap-3">
        <Avatar className="size-11 shrink-0">
          <AvatarImage alt={group.name} src={group.avatar ?? undefined} />
          <AvatarFallback>
            <UsersRoundIcon className="size-5 text-muted-foreground" />
          </AvatarFallback>
        </Avatar>
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold text-sm">{group.name}</div>
          <div className="mt-0.5 flex items-center gap-1.5">
            <Badge className="gap-1 text-[10px]" variant="secondary">
              <UsersRoundIcon className="size-3" />
              {t("memberCount", { count: group.memberCount })}
            </Badge>
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-3 rounded-lg border p-3">
        <div className="flex flex-col gap-1.5">
          <Label className="text-xs">{t("aiTriggerTitle")}</Label>
          <Select
            disabled={updateMutation.isPending}
            onValueChange={(value) => {
              if (value) {
                updateMutation.mutate({
                  workspaceId,
                  id: groupId,
                  aiTriggerMode: value as GroupAiTriggerMode,
                })
              }
            }}
            value={group.aiTriggerMode}
          >
            <SelectTrigger className="h-8 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="mention_or_prefix">
                {t("aiModes.mention_or_prefix")}
              </SelectItem>
              <SelectItem value="all">{t("aiModes.all")}</SelectItem>
              <SelectItem value="off">{t("aiModes.off")}</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="flex items-center justify-between gap-2">
          <Label className="text-xs" htmlFor={`group-allowed-${groupId}`}>
            {t("allowedToggle")}
          </Label>
          <Switch
            checked={group.isAllowed}
            disabled={updateMutation.isPending}
            id={`group-allowed-${groupId}`}
            onCheckedChange={(checked) =>
              updateMutation.mutate({
                workspaceId,
                id: groupId,
                isAllowed: checked,
              })
            }
          />
        </div>
      </div>

      <GroupMembersList groupId={groupId} workspaceId={workspaceId} />
    </div>
  )
}
