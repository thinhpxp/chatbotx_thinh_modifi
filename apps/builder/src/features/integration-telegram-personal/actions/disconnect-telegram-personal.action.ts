"use server"

import { workspaceActionClientAllowExpired } from "@/lib/safe-action"
import { disconnectTelegramPersonalAccount } from "../lib/manage-telegram-personal"
import { telegramPersonalAccountIdRequest } from "../schema/request"

export const disconnectTelegramPersonalAction =
  workspaceActionClientAllowExpired
    .inputSchema(telegramPersonalAccountIdRequest)
    .action(async ({ parsedInput }) => {
      await disconnectTelegramPersonalAccount(parsedInput)
    })
