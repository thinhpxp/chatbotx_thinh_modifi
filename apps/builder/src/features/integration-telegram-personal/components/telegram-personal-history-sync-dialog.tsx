"use client"

import { Button } from "@chatbotx.io/ui/components/ui/button"
import { Checkbox } from "@chatbotx.io/ui/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@chatbotx.io/ui/components/ui/dialog"
import { Label } from "@chatbotx.io/ui/components/ui/label"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Loader2Icon } from "lucide-react"
import { useTranslations } from "next-intl"
import { useId, useState } from "react"
import { toast } from "sonner"
import { orpc } from "@/lib/orpc/query"
import type { TelegramPersonalHistorySyncResource } from "../schema/resource"

const POLL_INTERVAL_MS = 5000
const LIVE_STATUSES = new Set(["init", "running"])

const isLive = (data: TelegramPersonalHistorySyncResource | undefined) =>
  Boolean(data?.run && LIVE_STATUSES.has(data.run.status))

export function TelegramPersonalHistorySyncDialog({
  workspaceId,
  accountId,
  open,
  onOpenChange,
}: {
  workspaceId: string
  accountId: string
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const t = useTranslations()
  const queryClient = useQueryClient()
  const aiCheckboxId = useId()
  const [aiChoice, setAiChoice] = useState<boolean | null>(null)

  const queryOptions = orpc.telegramPersonalAPI.getHistorySync.queryOptions({
    input: { workspaceId, id: accountId },
    enabled: open,
    refetchInterval: (query) =>
      isLive(query.state.data) ? POLL_INTERVAL_MS : false,
  })
  const syncQuery = useQuery(queryOptions)
  const data = syncQuery.data
  const aiReadsSyncedHistory = aiChoice ?? data?.aiReadsSyncedHistory ?? false
  const running = isLive(data) || data?.enabled

  const setSync = useMutation(
    orpc.telegramPersonalAPI.setHistorySync.mutationOptions({
      onSuccess: (next) => {
        queryClient.setQueryData(queryOptions.queryKey, next)
        toast.success(
          t(
            next.enabled
              ? "telegramPersonal.historySync.started"
              : "telegramPersonal.historySync.stopped",
          ),
        )
      },
      onError: (error) =>
        toast.error(error.message || t("telegramPersonal.errors.generic")),
    }),
  )

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("telegramPersonal.historySync.title")}</DialogTitle>
          <DialogDescription>
            {t("telegramPersonal.historySync.description")}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-3 text-sm">
          <div className="flex items-center gap-2">
            <Checkbox
              checked={aiReadsSyncedHistory}
              disabled={running || setSync.isPending}
              id={aiCheckboxId}
              onCheckedChange={(checked) => setAiChoice(checked === true)}
            />
            <Label htmlFor={aiCheckboxId}>
              {t("telegramPersonal.historySync.aiReadsLabel")}
            </Label>
          </div>

          {data?.run && (
            <div className="space-y-1 rounded-md border bg-muted/30 p-3 text-xs">
              <div>
                {t("telegramPersonal.historySync.statusLabel")}:{" "}
                <span className="font-medium">{data.run.status}</span>
              </div>
              <div>
                {t("telegramPersonal.historySync.counts", {
                  contacts: data.run.importedContactCount,
                  messages: data.run.importedMessageCount,
                  skipped: data.run.skippedCount,
                })}
              </div>
              {data.run.currentError && (
                <div className="text-destructive">{data.run.currentError}</div>
              )}
            </div>
          )}
        </div>

        <DialogFooter>
          {running ? (
            <Button
              disabled={setSync.isPending}
              onClick={() =>
                setSync.mutate({ workspaceId, id: accountId, enabled: false })
              }
              variant="destructive"
            >
              {setSync.isPending && (
                <Loader2Icon className="size-4 animate-spin" />
              )}
              {t("telegramPersonal.historySync.stop")}
            </Button>
          ) : (
            <Button
              disabled={setSync.isPending}
              onClick={() =>
                setSync.mutate({
                  workspaceId,
                  id: accountId,
                  enabled: true,
                  aiReadsSyncedHistory,
                })
              }
            >
              {setSync.isPending && (
                <Loader2Icon className="size-4 animate-spin" />
              )}
              {t("telegramPersonal.historySync.start")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
