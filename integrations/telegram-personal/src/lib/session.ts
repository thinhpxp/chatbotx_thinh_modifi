import { encryptUtils } from "@chatbotx.io/encryption"
import {
  type TelegramPersonalAuthValue,
  type TelegramPersonalSession,
  telegramPersonalSessionSchema,
} from "../schema"

const sessionAad = (telegramUserId: string): string =>
  `telegramPersonal:${telegramUserId}`

export const buildTelegramPersonalAuth = async (
  telegramUserId: string,
  session: TelegramPersonalSession,
): Promise<TelegramPersonalAuthValue> => ({
  authType: "custom",
  telegramUserId,
  session: await encryptUtils.encryptObject(
    telegramPersonalSessionSchema.parse(session),
    sessionAad(telegramUserId),
  ),
})

export const readTelegramPersonalSession = (
  auth: TelegramPersonalAuthValue,
): Promise<TelegramPersonalSession> =>
  encryptUtils.decryptObject(
    auth.session,
    telegramPersonalSessionSchema,
    sessionAad(auth.telegramUserId),
  )
