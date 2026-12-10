"use client"

import type {
  GroupAiTriggerMode,
  GroupReceiveMode,
} from "@chatbotx.io/database/partials"
import { Badge } from "@chatbotx.io/ui/components/ui/badge"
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
import type { TelegramPersonalAccountResource } from "../schema/resource"
import { useInvalidateTelegramPersonal } from "./use-invalidate-telegram-personal"

export function TelegramPersonalSettingsDialog({
  workspaceId,
  account,
  open,
  onOpenChange,
}: {
  workspaceId: string
  account: TelegramPersonalAccountResource
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const t = useTranslations("telegramPersonal.settings")
  const tChannels = useTranslations("channelGroups")
  const queryClient = useQueryClient()
  const invalidateAccounts = useInvalidateTelegramPersonal()
  const prefixesInputId = useId()
  const botsSwitchId = useId()

  const [aiRepliesToBots, setAiRepliesToBots] = useState(
    account.aiRepliesToBots,
  )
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
    setAiRepliesToBots(account.aiRepliesToBots)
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

  const saveMutation = useMutation(
    orpc.telegramPersonalAPI.updateSettings.mutationOptions({
      onSuccess: () => {
        toast.success(t("saved"))
        invalidateAccounts()
      },
      onError: (error) => toast.error(error.message),
    }),
  )

  const syncGroupsMutation = useMutation(
    orpc.telegramPersonalAPI.syncLiveGroups.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries({
          queryKey: orpc.channelGroupsAPI.list.key(),
        })
      },
      onError: (error) => toast.error(error.message),
    }),
  )

  const toggleGroupAllowedMutation = useMutation(
    orpc.channelGroupsAPI.update.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries({
          queryKey: orpc.channelGroupsAPI.list.key(),
        })
      },
      onError: (error) => toast.error(error.message),
    }),
  )

  const handleSave = () => {
    const prefixes = prefixesText
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
    saveMutation.mutate({
      workspaceId,
      id: account.id,
      aiRepliesToBots,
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
          <div className="flex items-center justify-between rounded-md border p-3">
            <div className="space-y-0.5 pe-4">
              <Label className="font-medium text-sm" htmlFor={botsSwitchId}>
                {t("aiRepliesToBotsLabel")}
              </Label>
              <p className="text-muted-foreground text-xs">
                {t("aiRepliesToBotsHint")}
              </p>
            </div>
            <Switch
              checked={aiRepliesToBots}
              id={botsSwitchId}
              onCheckedChange={setAiRepliesToBots}
            />
          </div>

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
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">
                    {tChannels("receiveModes.all")}
                  </SelectItem>
                  <SelectItem value="allowlist">
                    {tChannels("receiveModes.allowlist")}
                  </SelectItem>
                  <SelectItem value="off">
                    {tChannels("receiveModes.off")}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="flex min-w-0 flex-col gap-1.5">
              <Label className="text-xs">{t("aiTriggerModeLabel")}</Label>
              <Select
                onValueChange={(value) => {
                  if (value) {
                    setAiMode(value as GroupAiTriggerMode)
                  }
                }}
                value={aiMode}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="mention_or_prefix">
                    {tChannels("aiTriggerModes.mention_or_prefix")}
                  </SelectItem>
                  <SelectItem value="all">
                    {tChannels("aiTriggerModes.all")}
                  </SelectItem>
                  <SelectItem value="off">
                    {tChannels("aiTriggerModes.off")}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label className="text-xs" htmlFor={prefixesInputId}>
              {t("prefixesLabel")}
            </Label>
            <Input
              id={prefixesInputId}
              onChange={(e) => setPrefixesText(e.target.value)}
              placeholder="/ai, /bot, !bot"
              value={prefixesText}
            />
          </div>

          <div className="flex items-center justify-between gap-2 pt-2">
            <Label className="font-medium text-sm">
              {t("syncedGroupsTitle")}
            </Label>
            <Button
              disabled={syncGroupsMutation.isPending}
              onClick={() =>
                syncGroupsMutation.mutate({ workspaceId, id: account.id })
              }
              size="sm"
              variant="outline"
            >
              {syncGroupsMutation.isPending ? (
                <Loader2Icon className="h-4 w-4 animate-spin" />
              ) : (
                <RefreshCwIcon className="h-4 w-4" />
              )}
              {t("refreshGroups")}
            </Button>
          </div>

          <div className="min-w-0 overflow-x-auto rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("colGroup")}</TableHead>
                  <TableHead>{t("colMembers")}</TableHead>
                  <TableHead className="text-right">
                    {t("colAllowed")}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {groups.length === 0 ? (
                  <TableRow>
                    <TableCell
                      className="py-4 text-center text-muted-foreground text-sm"
                      colSpan={3}
                    >
                      {groupsQuery.isLoading ? (
                        <Loader2Icon className="mx-auto h-4 w-4 animate-spin" />
                      ) : (
                        t("noGroups")
                      )}
                    </TableCell>
                  </TableRow>
                ) : (
                  groups.map((group) => {
                    const meta = group.metadata as {
                      chatKind?: string
                      readOnly?: boolean
                    } | null
                    return (
                      <TableRow key={group.id}>
                        <TableCell className="max-w-xs truncate font-medium">
                          <span>{group.name}</span>
                          {meta?.chatKind === "channel" && (
                            <Badge className="ms-2" variant="secondary">
                              {t("channelBadge")}
                            </Badge>
                          )}
                          {meta?.readOnly && (
                            <Badge className="ms-1" variant="outline">
                              {t("readOnlyBadge")}
                            </Badge>
                          )}
                        </TableCell>
                        <TableCell>{group.memberCount}</TableCell>
                        <TableCell className="text-right">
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
                    )
                  })
                )}
              </TableBody>
            </Table>
          </div>
        </div>

        <DialogFooter className="shrink-0">
          <Button disabled={saveMutation.isPending} onClick={handleSave}>
            {saveMutation.isPending && (
              <Loader2Icon className="size-4 animate-spin" />
            )}
            {t("saveSettings")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
