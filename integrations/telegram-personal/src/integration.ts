import {
  Integration,
  type IntegrationDefinition,
  probeVerify,
  SdkException,
} from "@chatbotx.io/sdk"
import { telegramPersonalActions } from "./actions"
import { contactHandlers } from "./handlers/contact"
import { conversationHandlers } from "./handlers/conversation"
import { receiveMessage } from "./handlers/message/incoming-message"
import { sendFlowStep, sendMessage } from "./handlers/message/outgoing-message"
import { forgetTelegramApi } from "./lib/client"
import { isTelegramPersonalSessionError } from "./lib/error-mapper"
import type {
  TelegramPersonalActions,
  TelegramPersonalAuthValue,
  TelegramPersonalConfig,
} from "./schema"

export const TELEGRAM_PERSONAL_INTEGRATION_NAME = "telegramPersonal"

const config: IntegrationDefinition<
  TelegramPersonalConfig,
  TelegramPersonalAuthValue,
  TelegramPersonalActions
> = {
  name: TELEGRAM_PERSONAL_INTEGRATION_NAME,
  channels: {
    channel: {
      message: { receiveMessage, sendMessage, sendFlowStep },
      conversation: conversationHandlers,
      contact: contactHandlers,
    },
  },
  actions: telegramPersonalActions,
  connection: {
    kind: "channel",
    strategy: "self_serve",
    multiAccount: false,
    configFields: [],
    describe: (auth) => ({
      sourceId: auth.telegramUserId,
      displayName: "Telegram",
    }),
    verify: async ({ auth }) =>
      await probeVerify(() => telegramPersonalActions.verifySession({ auth }), {
        label: "Telegram personal account",
        isRevoked: isTelegramPersonalSessionError,
      }),
    isRevokedTokenError: isTelegramPersonalSessionError,
  },
  handleRequest: () => {
    throw new SdkException("Telegram personal accounts have no webhook")
  },
  disconnect: (auth) => {
    forgetTelegramApi(auth.telegramUserId)
    return Promise.resolve()
  },
}

export const integration = new Integration<
  IntegrationDefinition<
    TelegramPersonalConfig,
    TelegramPersonalAuthValue,
    TelegramPersonalActions
  >
>(config)
