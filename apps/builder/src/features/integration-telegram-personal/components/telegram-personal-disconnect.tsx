"use client"

import { useTranslations } from "next-intl"
import { useAction } from "next-safe-action/hooks"
import { useState } from "react"
import { toast } from "sonner"
import { DisconnectIntegrationDialog } from "@/features/common/components/disconnect-integration-dialog"
import { useInvalidateInboxes } from "@/features/inboxes/provider/inbox-hook"
import { disconnectTelegramPersonalAction } from "../actions/disconnect-telegram-personal.action"
import { useInvalidateTelegramPersonal } from "./use-invalidate-telegram-personal"

export function TelegramPersonalDisconnect({
  workspaceId,
  accountId,
  accountName,
}: {
  workspaceId: string
  accountId: string
  accountName: string
}) {
  const t = useTranslations()
  const invalidateAccounts = useInvalidateTelegramPersonal()
  const invalidateInboxes = useInvalidateInboxes()
  const [open, setOpen] = useState(false)

  const { execute, isPending } = useAction(disconnectTelegramPersonalAction, {
    onSuccess: () => {
      toast.success(
        t("messages.deletedSuccess", {
          feature: t("fields.telegramPersonal.label"),
        }),
      )
      invalidateAccounts()
      invalidateInboxes()
      setOpen(false)
    },
    onError: ({ error }) => {
      toast.error(error.serverError || t("telegramPersonal.errors.generic"))
    },
  })

  return (
    <DisconnectIntegrationDialog
      description={t("telegramPersonal.disconnectConfirm", {
        name: accountName,
      })}
      featureLabel={t("fields.telegramPersonal.label")}
      isPending={isPending}
      onConfirm={() => execute({ workspaceId, id: accountId })}
      onOpenChange={setOpen}
      open={open}
    />
  )
}
