import { integrationTelegramPersonalService } from "@chatbotx.io/business"
import {
  type TelegramPersonalAuthValue,
  integration as telegramPersonalIntegration,
} from "@chatbotx.io/integration-telegram-personal"
import type { LowJobTelegramPersonalSyncContacts } from "@chatbotx.io/worker-config"
import { logger } from "../lib/logger"

export async function handleTelegramPersonalSyncContacts(
  data: LowJobTelegramPersonalSyncContacts["data"],
): Promise<void> {
  const row = await integrationTelegramPersonalService.findActiveById({
    id: data.integrationId,
    workspaceId: data.workspaceId,
  })
  const contacts = await telegramPersonalIntegration.runAction("syncContacts", {
    auth: row.auth as TelegramPersonalAuthValue,
  })
  const result = await integrationTelegramPersonalService.syncContactsBulk({
    workspaceId: data.workspaceId,
    inboxId: data.inboxId,
    contacts,
  })
  logger.info(
    {
      workspaceId: data.workspaceId,
      inboxId: data.inboxId,
      total: contacts.length,
      created: result.created,
      updated: result.updated,
    },
    "Synced Telegram personal contacts",
  )
}
