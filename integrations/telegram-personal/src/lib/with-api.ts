import type { Context } from "@chatbotx.io/sdk"
import type { TelegramClient } from "@mtcute/core/client.js"
import type { TelegramPersonalAuthValue } from "../schema"
import { forgetTelegramApi, getTelegramApi } from "./client"
import {
  isTelegramPersonalSessionError,
  toTelegramPersonalChannelError,
  toTelegramPersonalLoginError,
} from "./error-mapper"
import { logger } from "./logger"

const markOfflineQuietly = async (
  ctx: Pick<Context<TelegramPersonalAuthValue>, "authStore">,
  reason: unknown,
): Promise<void> => {
  try {
    await ctx.authStore?.markOffline?.(reason)
  } catch (error) {
    logger.error(
      { err: error },
      "Failed to mark the Telegram personal channel offline",
    )
  }
}

export const withTelegramApi = async <T>(
  ctx: Pick<Context<TelegramPersonalAuthValue>, "auth" | "authStore">,
  call: (client: TelegramClient) => Promise<T>,
): Promise<T> => {
  let client: TelegramClient
  try {
    client = await getTelegramApi(ctx.auth)
  } catch (error) {
    const mapped = toTelegramPersonalLoginError(error)
    if (isTelegramPersonalSessionError(mapped)) {
      await markOfflineQuietly(ctx, mapped)
    }
    throw mapped
  }
  try {
    return await call(client)
  } catch (error) {
    const mapped = toTelegramPersonalChannelError(error)
    if (isTelegramPersonalSessionError(mapped)) {
      forgetTelegramApi(ctx.auth.telegramUserId)
      await markOfflineQuietly(ctx, mapped)
    }
    throw mapped
  }
}
