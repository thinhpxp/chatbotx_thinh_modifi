"use client"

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
import { useMutation } from "@tanstack/react-query"
import { CheckCircle2Icon, Loader2Icon, XCircleIcon } from "lucide-react"
import { useTranslations } from "next-intl"
import { useId, useState } from "react"
import { toast } from "sonner"
import { orpc } from "@/lib/orpc/query"
import type {
  TelegramPersonalAccountResource,
  TelegramPersonalProxyTestResource,
} from "../schema/resource"
import { useInvalidateTelegramPersonal } from "./use-invalidate-telegram-personal"

export const formatTelegramProxyAddress = (
  proxy: NonNullable<TelegramPersonalAccountResource["proxy"]>,
): string =>
  proxy.host.includes(":")
    ? `[${proxy.host}]:${proxy.port}`
    : `${proxy.host}:${proxy.port}`

export function TelegramPersonalProxyDialog({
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
  const t = useTranslations()
  const inputId = useId()
  const invalidateAccounts = useInvalidateTelegramPersonal()
  const [proxyUrl, setProxyUrl] = useState("")
  const [result, setResult] = useState<{
    url: string
    outcome: TelegramPersonalProxyTestResource
  } | null>(null)

  const close = () => {
    setProxyUrl("")
    setResult(null)
    onOpenChange(false)
  }

  const test = useMutation(
    orpc.telegramPersonalAPI.testProxy.mutationOptions({
      onSuccess: (outcome, input) =>
        setResult({ url: input.proxyUrl, outcome }),
      onError: (error) =>
        toast.error(error.message || t("telegramPersonal.errors.generic")),
    }),
  )

  const save = useMutation(
    orpc.telegramPersonalAPI.setProxy.mutationOptions({
      onSuccess: (_next, input) => {
        invalidateAccounts()
        toast.success(
          t(
            input.proxyUrl === null
              ? "telegramPersonal.proxy.removed"
              : "telegramPersonal.proxy.saved",
          ),
        )
        close()
      },
      onError: (error) =>
        toast.error(error.message || t("telegramPersonal.errors.generic")),
    }),
  )

  const testedOk = Boolean(
    result && result.url === proxyUrl.trim() && result.outcome.ok,
  )

  return (
    <Dialog onOpenChange={(next) => !next && close()} open={open}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("telegramPersonal.proxy.title")}</DialogTitle>
          <DialogDescription>
            {t("telegramPersonal.proxy.description")}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-3">
          {account.proxy && (
            <p className="text-muted-foreground text-xs">
              {t("telegramPersonal.proxy.current", {
                address: formatTelegramProxyAddress(account.proxy),
              })}
            </p>
          )}

          <div className="flex flex-col gap-1.5">
            <Label htmlFor={inputId}>
              {t("telegramPersonal.proxy.urlLabel")}
            </Label>
            <Input
              id={inputId}
              onChange={(e) => setProxyUrl(e.target.value)}
              placeholder="socks5://user:pass@1.2.3.4:1080"
              value={proxyUrl}
            />
          </div>

          {result && result.url === proxyUrl.trim() && (
            <div className="flex items-center gap-2 text-sm">
              {result.outcome.ok ? (
                <>
                  <CheckCircle2Icon className="size-4 text-emerald-600" />
                  <span>
                    {t("telegramPersonal.proxy.ok", {
                      ms: result.outcome.latencyMs ?? 0,
                    })}
                  </span>
                </>
              ) : (
                <>
                  <XCircleIcon className="size-4 text-destructive" />
                  <span className="text-destructive">
                    {t("telegramPersonal.proxy.failed", {
                      reason: result.outcome.reason ?? "error",
                    })}
                  </span>
                </>
              )}
            </div>
          )}
        </div>

        <DialogFooter className="flex flex-wrap gap-2">
          {account.proxy && (
            <Button
              className="me-auto"
              disabled={save.isPending}
              onClick={() =>
                save.mutate({ workspaceId, id: account.id, proxyUrl: null })
              }
              variant="destructive"
            >
              {t("telegramPersonal.proxy.remove")}
            </Button>
          )}
          <Button
            disabled={!proxyUrl.trim() || test.isPending}
            onClick={() =>
              test.mutate({ workspaceId, proxyUrl: proxyUrl.trim() })
            }
            variant="secondary"
          >
            {test.isPending && <Loader2Icon className="size-4 animate-spin" />}
            {t("telegramPersonal.proxy.test")}
          </Button>
          <Button
            disabled={!testedOk || save.isPending}
            onClick={() =>
              save.mutate({
                workspaceId,
                id: account.id,
                proxyUrl: proxyUrl.trim(),
              })
            }
          >
            {save.isPending && <Loader2Icon className="size-4 animate-spin" />}
            {t("actions.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
