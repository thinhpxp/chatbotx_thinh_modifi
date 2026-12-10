"use server"

import { zodBigintAsString } from "@chatbotx.io/utils"
import { z } from "zod"
import { pressTelegramPersonalCallbackButton } from "@/features/integration-telegram-personal/lib/manage-telegram-personal"
import { workspaceActionClient } from "@/lib/safe-action"

const pressCallbackInputSchema = z.object({
  messageId: z.string().min(1),
  createdAt: z.coerce.date(),
  callbackData: z.string().min(1).max(512),
})

export const pressTelegramCallbackAction = workspaceActionClient
  .bindArgsSchemas([zodBigintAsString()])
  .inputSchema(pressCallbackInputSchema)
  .action(async ({ bindArgsParsedInputs: [workspaceId], parsedInput }) =>
    pressTelegramPersonalCallbackButton({
      workspaceId,
      messageId: parsedInput.messageId,
      createdAt: parsedInput.createdAt,
      callbackData: parsedInput.callbackData,
    }),
  )
