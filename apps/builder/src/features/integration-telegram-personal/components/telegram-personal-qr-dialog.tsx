"use client"

import { Alert, AlertDescription } from "@chatbotx.io/ui/components/ui/alert"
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
import { useMutation, useQuery } from "@tanstack/react-query"
import { KeyRoundIcon, Loader2Icon, RefreshCwIcon } from "lucide-react"
import { useTranslations } from "next-intl"
import {
  type FormEvent,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react"
import { toast } from "sonner"
import { useInvalidateInboxes } from "@/features/inboxes/provider/inbox-hook"
import { orpc } from "@/lib/orpc/query"
import type { TelegramPersonalQrLoginResource } from "../schema/resource"
import { useInvalidateTelegramPersonal } from "./use-invalidate-telegram-personal"

const POLL_INTERVAL_MS = 2000

const FINISHED_STATUSES: ReadonlySet<
  TelegramPersonalQrLoginResource["status"]
> = new Set(["connected", "expired", "cancelled", "failed"])

const isFinished = (login: TelegramPersonalQrLoginResource | undefined) =>
  login ? FINISHED_STATUSES.has(login.status) : false

const ERROR_KEYS = {
  channelDuplicated: "telegramPersonal.qr.errors.channelDuplicated",
  channelLimitReached: "telegramPersonal.qr.errors.channelLimitReached",
  qrNotReady: "telegramPersonal.qr.errors.qrNotReady",
  badPassword: "telegramPersonal.qr.errors.badPassword",
  passwordAttemptsExceeded:
    "telegramPersonal.qr.errors.passwordAttemptsExceeded",
  missingPlatformCredential:
    "telegramPersonal.qr.errors.missingPlatformCredential",
  proxyUnreachable: "telegramPersonal.qr.errors.proxyUnreachable",
  unknown: "telegramPersonal.qr.errors.unknown",
} as const

const useSecondsLeft = (
  expiresAt: string | null | undefined,
): number | null => {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!expiresAt) {
      return
    }
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [expiresAt])
  if (!expiresAt) {
    return null
  }
  return Math.max(0, Math.round((Date.parse(expiresAt) - now) / 1000))
}

export function TelegramPersonalQrDialog({
  workspaceId,
  accountId,
  open,
  onOpenChange,
  onConnected,
}: {
  workspaceId: string
  accountId?: string | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onConnected?: (login: TelegramPersonalQrLoginResource) => void
}) {
  const t = useTranslations()
  const invalidateAccounts = useInvalidateTelegramPersonal()
  const invalidateInboxes = useInvalidateInboxes()
  const passwordInputId = useId()
  const [loginId, setLoginId] = useState<string | null>(null)
  const [password, setPassword] = useState("")
  const handledLoginId = useRef<string | null>(null)

  const start = useMutation(
    orpc.telegramPersonalAPI.startQrLogin.mutationOptions({
      onSuccess: (login) => setLoginId(login.id),
      onError: (error) =>
        toast.error(error.message || t("telegramPersonal.errors.generic")),
    }),
  )
  const cancel = useMutation(
    orpc.telegramPersonalAPI.cancelQrLogin.mutationOptions(),
  )
  const submitPassword = useMutation(
    orpc.telegramPersonalAPI.submitQrPassword.mutationOptions({
      onSuccess: () => {
        setPassword("")
      },
      onError: (error) =>
        toast.error(error.message || t("telegramPersonal.errors.generic")),
    }),
  )

  const loginQuery = useQuery(
    orpc.telegramPersonalAPI.getQrLogin.queryOptions({
      input: { workspaceId, id: loginId ?? "" },
      enabled: Boolean(loginId) && open,
      refetchInterval: (query) =>
        isFinished(query.state.data) ? false : POLL_INTERVAL_MS,
    }),
  )
  const login = loginQuery.data
  const secondsLeft = useSecondsLeft(
    login?.status === "qr" ? login.qrExpiresAt : null,
  )

  const { reset: resetStart } = start
  const resetAndClose = useCallback(() => {
    setLoginId(null)
    setPassword("")
    resetStart()
    onOpenChange(false)
  }, [resetStart, onOpenChange])

  const startLogin = useCallback(() => {
    setLoginId(null)
    setPassword("")
    start.mutate({ workspaceId, accountId: accountId ?? undefined })
  }, [start, workspaceId, accountId])

  useEffect(() => {
    if (open && !loginId && start.isIdle) {
      startLogin()
    }
  }, [open, loginId, start.isIdle, startLogin])

  useEffect(() => {
    if (login?.status !== "connected" || handledLoginId.current === login.id) {
      return
    }
    handledLoginId.current = login.id
    toast.success(
      t(
        login.reconnected
          ? "telegramPersonal.renewed"
          : "telegramPersonal.connected",
      ),
    )
    invalidateAccounts()
    invalidateInboxes()
    onConnected?.(login)
    resetAndClose()
  }, [
    login,
    t,
    invalidateAccounts,
    invalidateInboxes,
    onConnected,
    resetAndClose,
  ])

  const handleOpenChange = (next: boolean) => {
    if (next) {
      onOpenChange(true)
      return
    }
    if (loginId && !isFinished(login)) {
      cancel.mutate({ workspaceId, id: loginId })
    }
    resetAndClose()
  }

  const handlePasswordSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (!(loginId && password.trim()) || submitPassword.isPending) {
      return
    }
    submitPassword.mutate({
      workspaceId,
      id: loginId,
      password,
    })
  }

  const finishedMessage = (() => {
    switch (login?.status) {
      case "expired":
        return t("telegramPersonal.qr.expired")
      case "cancelled":
        return t("telegramPersonal.qr.cancelled")
      case "failed":
        return t(ERROR_KEYS[login.errorCode ?? "unknown"])
      default:
        return null
    }
  })()

  return (
    <Dialog onOpenChange={handleOpenChange} open={open}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("telegramPersonal.qr.title")}</DialogTitle>
          <DialogDescription>
            {t("telegramPersonal.qr.description")}
          </DialogDescription>
        </DialogHeader>

        {login?.status === "password_required" ? (
          <form className="flex flex-col gap-3" onSubmit={handlePasswordSubmit}>
            <div className="flex items-center gap-2 rounded-md border bg-muted/40 p-3 text-sm">
              <KeyRoundIcon className="size-4 shrink-0 text-primary" />
              <span>{t("telegramPersonal.qr.passwordRequired")}</span>
            </div>

            {login.passwordHint && (
              <p className="text-muted-foreground text-xs">
                {t("telegramPersonal.qr.passwordHint", {
                  hint: login.passwordHint,
                })}
              </p>
            )}

            {login.errorCode === "badPassword" && (
              <Alert variant="destructive">
                <AlertDescription>
                  {t("telegramPersonal.qr.errors.badPassword")}
                </AlertDescription>
              </Alert>
            )}

            <div className="flex flex-col gap-1.5">
              <Label htmlFor={passwordInputId}>
                {t("telegramPersonal.qr.passwordLabel")}
              </Label>
              <Input
                autoFocus
                disabled={submitPassword.isPending}
                id={passwordInputId}
                onChange={(e) => setPassword(e.target.value)}
                type="password"
                value={password}
              />
            </div>

            <Button
              disabled={!password.trim() || submitPassword.isPending}
              type="submit"
            >
              {submitPassword.isPending && (
                <Loader2Icon className="size-4 animate-spin" />
              )}
              {t("telegramPersonal.qr.submitPassword")}
            </Button>
          </form>
        ) : (
          <div className="flex flex-col items-center gap-3">
            <div className="flex size-56 items-center justify-center rounded-md border bg-white p-2 text-neutral-900">
              {login?.status === "qr" && login.qrImage ? (
                // biome-ignore lint/performance/noImgElement: base64 QR PNG
                <img
                  alt={t("telegramPersonal.qr.imageAlt")}
                  className="size-full"
                  height={208}
                  src={`data:image/png;base64,${login.qrImage}`}
                  width={208}
                />
              ) : (
                <div className="flex flex-col items-center gap-2 text-center text-neutral-500 text-sm">
                  {finishedMessage ? (
                    <p>{finishedMessage}</p>
                  ) : (
                    <>
                      <Loader2Icon className="animate-spin" />
                      <span>
                        {login?.status === "scanned"
                          ? t("telegramPersonal.qr.scanned")
                          : t("telegramPersonal.qr.preparing")}
                      </span>
                    </>
                  )}
                </div>
              )}
            </div>

            {login?.status === "qr" && secondsLeft !== null && (
              <p className="text-muted-foreground text-sm">
                {t("telegramPersonal.qr.expiresIn", { seconds: secondsLeft })}
              </p>
            )}

            <ol className="list-decimal space-y-1 ps-5 text-sm">
              <li>{t("telegramPersonal.qr.step1")}</li>
              <li>{t("telegramPersonal.qr.step2")}</li>
              <li>{t("telegramPersonal.qr.step3")}</li>
            </ol>
          </div>
        )}

        <DialogFooter>
          <Button
            disabled={start.isPending || !(isFinished(login) || start.isError)}
            onClick={startLogin}
            variant="secondary"
          >
            {start.isPending ? (
              <Loader2Icon className="size-4 animate-spin" />
            ) : (
              <RefreshCwIcon className="size-4" />
            )}
            {t("telegramPersonal.qr.newCode")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
