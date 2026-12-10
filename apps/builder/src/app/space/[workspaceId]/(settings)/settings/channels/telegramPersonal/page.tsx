import { getIdFromParams } from "@chatbotx.io/utils"
import { notFound } from "next/navigation"
import { TelegramPersonalManage } from "@/features/integration-telegram-personal/telegram-personal-manage"
import { requireVisibleChannel } from "@/lib/workspace/require-visible-channel"
import { resolveChannelCreatable } from "@/lib/workspace/resolve-channel-creatable"

export default async function SettingChannelTelegramPersonalPage(props: {
  params: Promise<{ workspaceId: string }>
}) {
  const workspaceId = getIdFromParams(await props.params, "workspaceId")
  if (!workspaceId) {
    return notFound()
  }

  await requireVisibleChannel(workspaceId, "telegramPersonal")
  const canCreate = await resolveChannelCreatable(
    workspaceId,
    "telegramPersonal",
  )

  return (
    <TelegramPersonalManage canCreate={canCreate} workspaceId={workspaceId} />
  )
}
