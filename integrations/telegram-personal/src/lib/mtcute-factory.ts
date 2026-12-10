import type { TelegramClient } from "@mtcute/core/client.js"

export type CreateMtClientOptions = {
  apiId: number
  apiHash: string
  proxyUrl?: string | null
  disableUpdates?: boolean
}

export type MtClientFactory = (options: CreateMtClientOptions) => TelegramClient

const FACTORY_SYMBOL = Symbol.for("chatbotx.telegramPersonal.mtClientFactory")

export const registerTelegramMtClientFactory = (
  factory: MtClientFactory,
): void => {
  ;(globalThis as Record<symbol, MtClientFactory | undefined>)[FACTORY_SYMBOL] =
    factory
}

export const createTelegramMtClient = (
  options: CreateMtClientOptions,
): TelegramClient => {
  const factory = (globalThis as Record<symbol, MtClientFactory | undefined>)[
    FACTORY_SYMBOL
  ]
  if (!factory) {
    throw new Error(
      "Telegram MTProto client factory is not registered in this runtime",
    )
  }
  return factory(options)
}
