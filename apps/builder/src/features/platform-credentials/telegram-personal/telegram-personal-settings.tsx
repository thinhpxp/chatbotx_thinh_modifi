"use client"

import {
  type TelegramPersonalCredentialPublic,
  type TelegramPersonalCredentialUpdate,
  telegramPersonalCredentialUpdateSchema,
} from "@chatbotx.io/database/partials"
import { InputField } from "@chatbotx.io/ui/components/form/input-field"
import { Button } from "@chatbotx.io/ui/components/ui/button"
import {
  Card,
  CardAction,
  CardContent,
  CardHeader,
  CardTitle,
} from "@chatbotx.io/ui/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@chatbotx.io/ui/components/ui/dialog"
import { Form } from "@chatbotx.io/ui/components/ui/form"
import { zodResolver } from "@hookform/resolvers/zod"
import { SiTelegram, SiTelegramHex } from "@icons-pack/react-simple-icons"
import { useHookFormAction } from "@next-safe-action/adapter-react-hook-form/hooks"
import { CopyIcon, Loader2Icon } from "lucide-react"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { useAction } from "next-safe-action/hooks"
import { useState } from "react"
import { toast } from "sonner"
import { useClipboard } from "@/hooks/use-clipboard"
import { CredentialFallbackNote } from "../credential-fallback-note"
import { DeleteCredentialDialog } from "../delete-credential-dialog"
import { useCredentialScope } from "../provider/credential-scope-context"
import { deleteTelegramPersonalSettingsAction } from "./delete-telegram-personal-settings.action"
import { updateTelegramPersonalSettingsAction } from "./update-telegram-personal-settings.action"

export function TelegramPersonalSettings({
  publicConfig,
  isInherited = false,
}: {
  publicConfig: TelegramPersonalCredentialPublic | null
  isInherited?: boolean
}) {
  const t = useTranslations()
  const { handleCopy } = useClipboard()

  return (
    <Card>
      <CardHeader className="items-center justify-center">
        <CardTitle className="flex items-center gap-2">
          <SiTelegram className="size-6" fill={SiTelegramHex} />
          <span>{t("fields.telegramPersonal.label")}</span>
        </CardTitle>
        <CardAction>
          <EditTelegramPersonalSettingsDialog publicConfig={publicConfig} />
        </CardAction>
      </CardHeader>
      <CardContent>
        {publicConfig?.apiId ? (
          <div className="flex flex-col gap-2">
            <div className="font-bold">
              {t("telegramPersonal.credentials.apiIdLabel")}:
            </div>
            <div className="flex items-center gap-2">
              <span className="truncate font-mono">{publicConfig.apiId}</span>
              <Button
                className="flex-none"
                onClick={() => handleCopy(publicConfig.apiId)}
                size="icon"
                type="button"
                variant="outline"
              >
                <CopyIcon className="size-4" />
              </Button>
            </div>
          </div>
        ) : (
          <CredentialFallbackNote isInherited={isInherited} />
        )}
      </CardContent>
    </Card>
  )
}

function EditTelegramPersonalSettingsDialog({
  publicConfig,
}: {
  publicConfig: TelegramPersonalCredentialPublic | null
}) {
  const t = useTranslations()
  const router = useRouter()
  const [open, setOpen] = useState(false)

  return (
    <Dialog onOpenChange={setOpen} open={open}>
      <DialogTrigger
        render={
          <Button size="sm" variant="outline">
            {t("actions.edit")}
          </Button>
        }
      />
      <DialogContent>
        <DialogTitle>
          {t("messages.editFeature", {
            feature: t("fields.telegramPersonal.label"),
          })}
        </DialogTitle>
        <DialogDescription>
          {t("telegramPersonal.credentials.description")}
        </DialogDescription>

        <EditTelegramPersonalSettingsForm
          onClose={() => {
            setOpen(false)
            router.refresh()
          }}
          publicConfig={publicConfig}
        />
      </DialogContent>
    </Dialog>
  )
}

function EditTelegramPersonalSettingsForm({
  publicConfig,
  onClose,
}: {
  publicConfig: TelegramPersonalCredentialPublic | null
  onClose?: () => void
}) {
  const t = useTranslations()
  const scope = useCredentialScope()

  const { form, handleSubmitWithAction, resetFormAndAction } =
    useHookFormAction(
      updateTelegramPersonalSettingsAction.bind(null, scope),
      zodResolver(telegramPersonalCredentialUpdateSchema),
      {
        actionProps: {
          onSuccess: () => {
            onClose?.()
          },
          onError: ({ error }) => {
            if (error.serverError) {
              toast.error(error.serverError)
            }
          },
        },
        formProps: {
          mode: "onChange",
          defaultValues: {
            apiId: publicConfig?.apiId ?? "",
            apiHash: "",
          } satisfies TelegramPersonalCredentialUpdate,
        },
      },
    )

  const { execute: executeDelete, isPending: isDeleting } = useAction(
    deleteTelegramPersonalSettingsAction.bind(null, scope),
    {
      onSuccess: () => {
        toast.success(
          t("messages.deletedSuccess", {
            feature: t("fields.telegramPersonal.label"),
          }),
        )
        onClose?.()
      },
      onError: ({ error }) =>
        error.serverError && toast.error(error.serverError),
    },
  )

  return (
    <Form {...form}>
      <form className="flex flex-col gap-4" onSubmit={handleSubmitWithAction}>
        <InputField
          label={t("telegramPersonal.credentials.apiIdLabel")}
          name="apiId"
          placeholder="12345678"
          required
        />

        <InputField
          description={
            publicConfig?.apiId
              ? t("telegramPersonal.credentials.apiHashKeepExisting")
              : undefined
          }
          label={t("telegramPersonal.credentials.apiHashLabel")}
          name="apiHash"
          required={!publicConfig?.apiId}
          type="password"
        />

        <div className="flex items-center justify-between gap-2">
          {publicConfig !== null && (
            <DeleteCredentialDialog
              disabled={form.formState.isSubmitting}
              feature={t("fields.telegramPersonal.label")}
              isDeleting={isDeleting}
              onConfirm={() => executeDelete()}
            />
          )}
          <div className="ms-auto flex gap-2">
            <Button
              onClick={() => {
                resetFormAndAction()
                onClose?.()
              }}
              type="button"
              variant="outline"
            >
              {t("actions.cancel")}
            </Button>
            <Button
              disabled={
                !form.formState.isValid ||
                form.formState.isSubmitting ||
                isDeleting
              }
              type="submit"
            >
              {form.formState.isSubmitting && (
                <Loader2Icon className="size-4 animate-spin" />
              )}
              {t("actions.save")}
            </Button>
          </div>
        </div>
      </form>
    </Form>
  )
}
