"use client"

import type {
  GroupAiTriggerMode,
  GroupReceiveMode,
} from "@chatbotx.io/database/partials"
import { Button } from "@chatbotx.io/ui/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@chatbotx.io/ui/components/ui/dialog"
import { Input } from "@chatbotx.io/ui/components/ui/input"
import { Label } from "@chatbotx.io/ui/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@chatbotx.io/ui/components/ui/select"
import { Switch } from "@chatbotx.io/ui/components/ui/switch"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@chatbotx.io/ui/components/ui/table"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Loader2Icon, RefreshCwIcon } from "lucide-react"
import { useTranslations } from "next-intl"
import { useEffect, useId, useState } from "react"
import { toast } from "sonner"
import { orpc } from "@/lib/orpc/query"
import type { ZaloPersonalAccountResource } from "../schema/resource"
import { useInvalidateZaloPersonal } from "./use-invalidate-zalo-personal"

export function ZaloGroupSettingsDialog({
  workspaceId,
  account,
  open,
  onOpenChange,
}: {
  workspaceId: string
  account: ZaloPersonalAccountResource
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const t = useTranslations("zaloPersonal.groups")
  const tChannels = useTranslations("channelGroups")
  const queryClient = useQueryClient()
  const invalidateAccounts = useInvalidateZaloPersonal()
  const prefixesInputId = useId()

  const [receiveMode, setReceiveMode] = useState<GroupReceiveMode>(
    account.groupReceiveMode ?? "all",
  )
  const [aiMode, setAiMode] = useState<GroupAiTriggerMode>(
    account.groupAiTriggerMode ?? "mention_or_prefix",
  )
  const [prefixesText, setPrefixesText] = useState(
    (account.groupAiTriggerPrefixes ?? ["/ai", "/bot", "!bot"]).join(", "),
  )

  useEffect(() => {
    setReceiveMode(account.groupReceiveMode ?? "all")
    setAiMode(account.groupAiTriggerMode ?? "mention_or_prefix")
    setPrefixesText(
      (account.groupAiTriggerPrefixes ?? ["/ai", "/bot", "!bot"]).join(", "),
    )
  }, [account])

  const groupsQuery = useQuery({
    ...orpc.channelGroupsAPI.list.queryOptions({
      input: {
        workspaceId,
        inboxId: account.inboxId,
        limit: 100,
      },
    }),
    enabled: open,
  })

  const saveSettingsMutation = useMutation(
    orpc.zaloPersonalAPI.updateGroupSettings.mutationOptions({
      onSuccess: () => {
        toast.success(t("settingsSaved"))
        invalidateAccounts()
      },
      onError: (error) => {
        toast.error(error.message)
      },
    }),
  )

  const syncGroupsMutation = useMutation(
    orpc.zaloPersonalAPI.syncLiveGroups.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries({
          queryKey: orpc.channelGroupsAPI.list.key(),
        })
      },
      onError: (error) => {
        toast.error(error.message)
      },
    }),
  )

  const toggleGroupAllowedMutation = useMutation(
    orpc.channelGroupsAPI.update.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries({
          queryKey: orpc.channelGroupsAPI.list.key(),
        })
      },
      onError: (error) => {
        toast.error(error.message)
      },
    }),
  )

  const handleSave = () => {
    const prefixes = prefixesText
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
    saveSettingsMutation.mutate({
      workspaceId,
      id: account.id,
      groupReceiveMode: receiveMode,
      groupAiTriggerMode: aiMode,
      groupAiTriggerPrefixes: prefixes.length > 0 ? prefixes : ["/ai"],
    })
  }

  const groups = groupsQuery.data?.data ?? []

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="flex max-h-[85vh] flex-col overflow-hidden sm:max-w-2xl">
        <DialogHeader className="shrink-0">
          <DialogTitle>
            {t("title")} — {account.name}
          </DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-y-auto py-2 pr-1">
          <div className="grid min-w-0 gap-4 sm:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-1.5">
              <Label className="text-xs">{t("receiveModeLabel")}</Label>
              <Select
                onValueChange={(value) => {
                  if (value) {
                    setReceiveMode(value as GroupReceiveMode)
                  }
                }}
                value={receiveMode}
              >
                <SelectTrigger className="w-full min-w-0">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t("receiveModes.all")}</SelectItem>
                  <SelectItem value="allowlist">
                    {t("receiveModes.allowlist")}
                  </SelectItem>
                  <SelectItem value="off">{t("receiveModes.off")}</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="flex min-w-0 flex-col gap-1.5">
              <Label className="text-xs">{t("defaultAiModeLabel")}</Label>
              <Select
                onValueChange={(value) => {
                  if (value) {
                    setAiMode(value as GroupAiTriggerMode)
                  }
                }}
                value={aiMode}
              >
                <SelectTrigger className="w-full min-w-0">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="mention_or_prefix">
                    {tChannels("aiModes.mention_or_prefix")}
                  </SelectItem>
                  <SelectItem value="all">
                    {tChannels("aiModes.all")}
                  </SelectItem>
                  <SelectItem value="off">
                    {tChannels("aiModes.off")}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="flex min-w-0 flex-col gap-1.5">
            <Label className="text-xs" htmlFor={prefixesInputId}>
              {t("prefixesLabel")}
            </Label>
            <Input
              id={prefixesInputId}
              onChange={(event) => setPrefixesText(event.target.value)}
              placeholder="/ai, /bot, !bot"
              value={prefixesText}
            />
            <span className="text-muted-foreground text-xs">
              {t("prefixesHint")}
            </span>
          </div>

          <div className="flex min-w-0 items-center justify-between gap-2 pt-2">
            <span className="truncate font-medium text-sm">
              {tChannels("panelTitle")} ({groups.length})
            </span>
            <Button
              className="shrink-0"
              disabled={syncGroupsMutation.isPending}
              onClick={() =>
                syncGroupsMutation.mutate({ workspaceId, id: account.id })
              }
              size="sm"
              type="button"
              variant="outline"
            >
              {syncGroupsMutation.isPending ? (
                <Loader2Icon className="size-3.5 animate-spin" />
              ) : (
                <RefreshCwIcon className="size-3.5" />
              )}
              {t("syncGroupsButton")}
            </Button>
          </div>

          <div className="max-h-60 min-w-0 shrink-0 overflow-y-auto rounded-md border">
            <Table className="w-full table-fixed">
              <TableHeader>
                <TableRow>
                  <TableHead>{t("groupColumn")}</TableHead>
                  <TableHead className="w-24 text-center">
                    {t("membersColumn")}
                  </TableHead>
                  <TableHead className="w-24 text-end">
                    {t("allowedColumn")}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {groups.length === 0 ? (
                  <TableRow>
                    <TableCell
                      className="text-center text-muted-foreground text-xs"
                      colSpan={3}
                    >
                      {groupsQuery.isLoading ? (
                        <Loader2Icon className="mx-auto size-4 animate-spin" />
                      ) : (
                        t("noGroupsFound")
                      )}
                    </TableCell>
                  </TableRow>
                ) : (
                  groups.map((group) => (
                    <TableRow key={group.id}>
                      <TableCell
                        className="whitespace-normal break-words font-medium text-xs"
                        title={group.name}
                      >
                        {group.name}
                      </TableCell>
                      <TableCell className="text-center text-muted-foreground text-xs">
                        {group.memberCount}
                      </TableCell>
                      <TableCell className="text-end">
                        <Switch
                          checked={group.isAllowed}
                          disabled={toggleGroupAllowedMutation.isPending}
                          onCheckedChange={(checked) =>
                            toggleGroupAllowedMutation.mutate({
                              workspaceId,
                              id: group.id,
                              isAllowed: checked,
                            })
                          }
                        />
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </div>

        <DialogFooter className="shrink-0">
          <Button
            disabled={saveSettingsMutation.isPending}
            onClick={handleSave}
            type="button"
          >
            {saveSettingsMutation.isPending && (
              <Loader2Icon className="size-4 animate-spin" />
            )}
            {t("saveSettings")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
