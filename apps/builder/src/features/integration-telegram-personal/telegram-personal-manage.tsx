"use client"

import { Badge } from "@chatbotx.io/ui/components/ui/badge"
import { Button } from "@chatbotx.io/ui/components/ui/button"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@chatbotx.io/ui/components/ui/table"
import { useMutation, useQuery } from "@tanstack/react-query"
import {
  GlobeIcon,
  HistoryIcon,
  Loader2Icon,
  PlusCircleIcon,
  QrCodeIcon,
  Settings2Icon,
  UsersIcon,
} from "lucide-react"
import { useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { useState } from "react"
import { toast } from "sonner"
import { AddChannelButton } from "@/features/inboxes/components/add-channel-button"
import { InboxMarkReadOnOutboundSwitch } from "@/features/inboxes/components/inbox-mark-read-on-outbound-switch"
import { useInvalidateInboxes } from "@/features/inboxes/provider/inbox-hook"
import { orpc } from "@/lib/orpc/query"
import { TelegramPersonalDisconnect } from "./components/telegram-personal-disconnect"
import { TelegramPersonalHistorySyncDialog } from "./components/telegram-personal-history-sync-dialog"
import {
  formatTelegramProxyAddress,
  TelegramPersonalProxyDialog,
} from "./components/telegram-personal-proxy-dialog"
import { TelegramPersonalQrDialog } from "./components/telegram-personal-qr-dialog"
import { TelegramPersonalSettingsDialog } from "./components/telegram-personal-settings-dialog"
import { useInvalidateTelegramPersonal } from "./components/use-invalidate-telegram-personal"
import { TELEGRAM_PERSONAL_CONNECT_PARAM } from "./lib/constants"
import type { TelegramPersonalAccountResource } from "./schema/resource"

type Status = TelegramPersonalAccountResource["status"]

const STATUS_KEYS = {
  connected: "telegramPersonal.status.connected",
  degraded: "telegramPersonal.status.connected",
  needs_reauth: "telegramPersonal.status.needsReauth",
  paused: "telegramPersonal.status.paused",
  disconnected: "telegramPersonal.status.disconnected",
} as const satisfies Record<Status, string>

export const TELEGRAM_PERSONAL_LAST_ERROR_KEYS = {
  session_expired: "telegramPersonal.lastError.sessionExpired",
  flood_wait: "telegramPersonal.lastError.floodWait",
  proxy_unreachable: "telegramPersonal.lastError.proxyUnreachable",
  connection_error: "telegramPersonal.lastError.connectionError",
} as const satisfies Record<
  NonNullable<TelegramPersonalAccountResource["lastError"]>,
  string
>

type ActiveDialog =
  | { type: "proxy"; accountId: string }
  | { type: "history"; accountId: string }
  | { type: "settings"; accountId: string }

export function TelegramPersonalManage({
  canCreate = true,
  workspaceId,
}: {
  canCreate?: boolean
  workspaceId: string
}) {
  const t = useTranslations()
  const searchParams = useSearchParams()
  const [qrOpen, setQrOpen] = useState(
    () =>
      canCreate && searchParams.get(TELEGRAM_PERSONAL_CONNECT_PARAM) === "1",
  )
  const [rescanAccountId, setRescanAccountId] = useState<string | null>(null)
  const [dialog, setDialog] = useState<ActiveDialog | null>(null)

  const accountsQuery = useQuery(
    orpc.telegramPersonalAPI.list.queryOptions({ input: { workspaceId } }),
  )
  const accounts = accountsQuery.data?.data ?? []
  const activeAccount = dialog
    ? accounts.find((account) => account.id === dialog.accountId)
    : undefined

  const openQr = (accountId: string | null) => {
    setRescanAccountId(accountId)
    setQrOpen(true)
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex justify-end gap-2">
        <AddChannelButton
          canCreate={canCreate}
          label={t("fields.telegramPersonal.label")}
          render={
            <Button onClick={() => openQr(null)} size="sm" variant="secondary">
              <PlusCircleIcon className="h-4 w-4" />
              {t("actions.addFeature", {
                feature: t("fields.telegramPersonal.label"),
              })}
            </Button>
          }
        />
      </div>

      <div className="overflow-x-auto rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("fields.name.label")}</TableHead>
              <TableHead>{t("telegramPersonal.statusLabel")}</TableHead>
              <TableHead>{t("inboxes.markReadOnOutbound.label")}</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {accounts.length === 0 ? (
              <TableRow>
                <TableCell className="h-24 text-center" colSpan={4}>
                  {t("messages.noFeatureFound", {
                    feature: t("fields.telegramPersonal.label"),
                  })}
                </TableCell>
              </TableRow>
            ) : (
              accounts.map((account) => (
                <AccountRow
                  account={account}
                  key={account.id}
                  onOpenHistory={() =>
                    setDialog({ type: "history", accountId: account.id })
                  }
                  onOpenProxy={() =>
                    setDialog({ type: "proxy", accountId: account.id })
                  }
                  onOpenSettings={() =>
                    setDialog({ type: "settings", accountId: account.id })
                  }
                  onScanAgain={() => openQr(account.id)}
                  workspaceId={workspaceId}
                />
              ))
            )}
          </TableBody>
        </Table>
      </div>

      <TelegramPersonalQrDialog
        accountId={rescanAccountId}
        onOpenChange={(open) => {
          setQrOpen(open)
          if (!open) {
            setRescanAccountId(null)
          }
        }}
        open={qrOpen}
        workspaceId={workspaceId}
      />

      {dialog?.type === "proxy" && activeAccount && (
        <TelegramPersonalProxyDialog
          account={activeAccount}
          onOpenChange={(open) => !open && setDialog(null)}
          open
          workspaceId={workspaceId}
        />
      )}

      {dialog?.type === "history" && activeAccount && (
        <TelegramPersonalHistorySyncDialog
          accountId={activeAccount.id}
          onOpenChange={(open) => !open && setDialog(null)}
          open
          workspaceId={workspaceId}
        />
      )}

      {dialog?.type === "settings" && activeAccount && (
        <TelegramPersonalSettingsDialog
          account={activeAccount}
          onOpenChange={(open) => !open && setDialog(null)}
          open
          workspaceId={workspaceId}
        />
      )}
    </div>
  )
}

function AccountRow({
  account,
  workspaceId,
  onScanAgain,
  onOpenSettings,
  onOpenHistory,
  onOpenProxy,
}: {
  account: TelegramPersonalAccountResource
  workspaceId: string
  onScanAgain: () => void
  onOpenSettings: () => void
  onOpenHistory: () => void
  onOpenProxy: () => void
}) {
  const t = useTranslations()
  const invalidateAccounts = useInvalidateTelegramPersonal()
  const invalidateInboxes = useInvalidateInboxes()
  const needsReconnect = account.status === "needs_reauth"
  const proxyBroken = account.lastError === "proxy_unreachable"

  const reconnect = useMutation(
    orpc.telegramPersonalAPI.reconnect.mutationOptions({
      onSuccess: () => {
        toast.success(t("telegramPersonal.reconnected"))
        invalidateAccounts()
        invalidateInboxes()
      },
      onError: (error) => {
        toast.error(error.message || t("telegramPersonal.errors.generic"))
      },
    }),
  )

  const syncContacts = useMutation(
    orpc.telegramPersonalAPI.syncContacts.mutationOptions({
      onSuccess: () => {
        toast.success(t("telegramPersonal.syncContactsQueued"))
      },
      onError: (error) => {
        toast.error(error.message || t("telegramPersonal.errors.generic"))
      },
    }),
  )

  return (
    <TableRow>
      <TableCell>
        <div className="font-medium">{account.name}</div>
        {account.username && (
          <div className="text-muted-foreground text-xs">
            @{account.username}
          </div>
        )}
        {account.phoneNumber && (
          <div className="text-muted-foreground text-xs">
            {account.phoneNumber}
          </div>
        )}
        <div className="text-muted-foreground text-xs">
          {account.proxy
            ? t("telegramPersonal.proxy.rowLabel", {
                address: formatTelegramProxyAddress(account.proxy),
              })
            : t("telegramPersonal.proxy.rowNone")}
        </div>
      </TableCell>
      <TableCell>
        <Badge variant={needsReconnect ? "destructive" : "secondary"}>
          {t(STATUS_KEYS[account.status])}
        </Badge>
        {needsReconnect && account.lastError && (
          <div className="mt-1 max-w-64 text-muted-foreground text-xs">
            {t(TELEGRAM_PERSONAL_LAST_ERROR_KEYS[account.lastError])}
          </div>
        )}
      </TableCell>
      <TableCell>
        <InboxMarkReadOnOutboundSwitch
          inboxId={account.inboxId}
          workspaceId={workspaceId}
        />
      </TableCell>
      <TableCell className="flex flex-wrap justify-end gap-2">
        {needsReconnect && !proxyBroken && (
          <Button onClick={onScanAgain} size="sm" variant="outline">
            <QrCodeIcon className="h-4 w-4" />
            {t("telegramPersonal.scanAgain")}
          </Button>
        )}
        {needsReconnect && account.lastError !== "session_expired" && (
          <Button
            disabled={reconnect.isPending}
            onClick={() => reconnect.mutate({ workspaceId, id: account.id })}
            size="sm"
            variant="outline"
          >
            {reconnect.isPending && (
              <Loader2Icon className="h-4 w-4 animate-spin" />
            )}
            {t("telegramPersonal.reconnect")}
          </Button>
        )}
        <Button
          disabled={syncContacts.isPending}
          onClick={() => syncContacts.mutate({ workspaceId, id: account.id })}
          size="sm"
          variant="outline"
        >
          {syncContacts.isPending ? (
            <Loader2Icon className="h-4 w-4 animate-spin" />
          ) : (
            <UsersIcon className="h-4 w-4" />
          )}
          {t("telegramPersonal.syncContacts")}
        </Button>
        <Button onClick={onOpenHistory} size="sm" variant="outline">
          <HistoryIcon className="h-4 w-4" />
          {t("telegramPersonal.historySync.open")}
        </Button>
        <Button onClick={onOpenSettings} size="sm" variant="outline">
          <Settings2Icon className="h-4 w-4" />
          {t("telegramPersonal.settings.open")}
        </Button>
        <Button
          onClick={onOpenProxy}
          size="sm"
          variant={proxyBroken ? "destructive" : "outline"}
        >
          <GlobeIcon className="h-4 w-4" />
          {t(
            proxyBroken
              ? "telegramPersonal.proxy.fix"
              : "telegramPersonal.proxy.open",
          )}
        </Button>
        <TelegramPersonalDisconnect
          accountId={account.id}
          accountName={account.name}
          workspaceId={workspaceId}
        />
      </TableCell>
    </TableRow>
  )
}
