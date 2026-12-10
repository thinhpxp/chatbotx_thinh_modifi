"use server"

import { platformCredentialService } from "@chatbotx.io/business"
import { ChatbotXException } from "@chatbotx.io/business/errors"
import {
  type TelegramPersonalCredential,
  telegramPersonalCredentialUpdateSchema,
} from "@chatbotx.io/database/partials"
import { authActionClient } from "@/lib/safe-action"
import { credentialScopeSchema, resolveCredentialScopedUserId } from "../scope"

export const updateTelegramPersonalSettingsAction = authActionClient
  .bindArgsSchemas([credentialScopeSchema])
  .inputSchema(telegramPersonalCredentialUpdateSchema)
  .action(async ({ ctx, bindArgsParsedInputs: [scope], parsedInput }) => {
    const scopedUserId = await resolveCredentialScopedUserId(ctx.user, scope)
    const existing =
      await platformCredentialService.findDecrypted<"telegramPersonal">({
        userId: scopedUserId,
        type: "telegramPersonal",
      })
    const apiHash =
      parsedInput.apiHash?.trim() || existing?.config.apiHash.trim() || ""
    if (!apiHash) {
      throw new ChatbotXException("API Hash is required", "badRequest", 400)
    }

    const config: TelegramPersonalCredential = {
      apiId: parsedInput.apiId,
      apiHash,
    }

    await platformCredentialService.upsert({
      userId: scopedUserId,
      type: "telegramPersonal",
      config,
    })
  })
