import { z } from "zod"
import {
  possibleErrorsOnDeletingResource,
  possibleErrorsOnFindingResource,
  possibleErrorsOnListingResource,
  possibleErrorsOnMutatingResource,
  possibleErrorsOnReadingTelegramPersonalResource,
  possibleErrorsOnSettingTelegramPersonalProxy,
  possibleErrorsOnStartingTelegramPersonalQrLogin,
  possibleErrorsOnTelegramPersonalRequest,
  possibleErrorsOnTestingTelegramPersonalProxy,
} from "@/lib/orpc/orpc-error-helper"
import { workspaceTokenAuthAPIForScope } from "@/orpc"
import {
  cancelTelegramPersonalQrLogin,
  disconnectTelegramPersonalAccount,
  findTelegramPersonalUser,
  getTelegramPersonalAccount,
  getTelegramPersonalHistorySync,
  getTelegramPersonalQrLogin,
  listTelegramPersonalAccounts,
  listTelegramPersonalLiveGroups,
  pressTelegramPersonalCallbackButton,
  reconnectTelegramPersonalAccount,
  setTelegramPersonalHistorySync,
  setTelegramPersonalProxy,
  startTelegramPersonalQrLogin,
  submitTelegramPersonalQrPassword,
  syncTelegramPersonalContactsNow,
  syncTelegramPersonalLiveGroups,
  testTelegramPersonalProxy,
  updateTelegramPersonalSettings,
} from "../lib/manage-telegram-personal"
import {
  telegramPersonalAccountIdRequest,
  telegramPersonalFindUserRequest,
  telegramPersonalPressCallbackRequest,
  telegramPersonalQrLoginIdRequest,
  telegramPersonalSetHistorySyncRequest,
  telegramPersonalSetProxyRequest,
  telegramPersonalStartQrLoginRequest,
  telegramPersonalSubmitPasswordRequest,
  telegramPersonalTestProxyRequest,
  telegramPersonalUpdateSettingsRequest,
} from "../schema/request"
import {
  telegramPersonalAccountResource,
  telegramPersonalCallbackAnswerResource,
  telegramPersonalFoundUserResource,
  telegramPersonalHistorySyncResource,
  telegramPersonalLiveGroupResource,
  telegramPersonalProxyTestResource,
  telegramPersonalQrLoginResource,
} from "../schema/resource"

const workspaceTokenAuthAPI = workspaceTokenAuthAPIForScope("channels")

export const telegramPersonalPublicRouter = {
  startQrLogin: workspaceTokenAuthAPI
    .route({
      method: "POST",
      path: "/v1/telegram-personal/qr-logins",
      summary: "Start Telegram personal QR login",
      description:
        'Starts connecting a personal Telegram account via MTProto QR code. Poll `telegramPersonal.getQrLogin` every 2 seconds. If the account has Two-Step Verification enabled (`status: "password_required"`), call `telegramPersonal.submitQrPassword` or collect it in UI.',
      successStatus: 201,
      tags: ["Channels"],
    })
    .input(telegramPersonalStartQrLoginRequest.omit({ workspaceId: true }))
    .output(telegramPersonalQrLoginResource)
    .errors(possibleErrorsOnStartingTelegramPersonalQrLogin)
    .handler(({ context, input }) =>
      startTelegramPersonalQrLogin({
        workspaceId: context.workspace.id,
        user: null,
        accountId: input.accountId,
      }),
    ),

  getQrLogin: workspaceTokenAuthAPI
    .route({
      method: "GET",
      path: "/v1/telegram-personal/qr-logins/{id}",
      summary: "Get Telegram personal QR login",
      description:
        "Returns the current QR code (`qrImage` base64 PNG), expiry timestamp, `password_required` hint when 2FA is needed, or `connected` status with `inboxId`.",
      tags: ["Channels"],
    })
    .input(telegramPersonalQrLoginIdRequest.omit({ workspaceId: true }))
    .output(telegramPersonalQrLoginResource)
    .errors(possibleErrorsOnFindingResource)
    .handler(({ context, input }) =>
      getTelegramPersonalQrLogin({
        workspaceId: context.workspace.id,
        id: input.id,
      }),
    ),

  submitQrPassword: workspaceTokenAuthAPI
    .route({
      method: "POST",
      path: "/v1/telegram-personal/qr-logins/{id}/password",
      summary: "Submit Telegram 2FA password for QR login",
      description:
        "Submits the account's Two-Step Verification cloud password while `status` is `password_required`. Up to 3 attempts are permitted per QR session.",
      tags: ["Channels"],
    })
    .input(telegramPersonalSubmitPasswordRequest.omit({ workspaceId: true }))
    .output(telegramPersonalQrLoginResource)
    .errors(possibleErrorsOnMutatingResource)
    .handler(({ context, input }) =>
      submitTelegramPersonalQrPassword({
        workspaceId: context.workspace.id,
        id: input.id,
        password: input.password,
      }),
    ),

  cancelQrLogin: workspaceTokenAuthAPI
    .route({
      method: "POST",
      path: "/v1/telegram-personal/qr-logins/{id}/cancel",
      summary: "Cancel Telegram personal QR login",
      description:
        "Aborts an in-flight QR login session and releases its background worker resources.",
      tags: ["Channels"],
    })
    .input(telegramPersonalQrLoginIdRequest.omit({ workspaceId: true }))
    .output(telegramPersonalQrLoginResource)
    .errors(possibleErrorsOnMutatingResource)
    .handler(({ context, input }) =>
      cancelTelegramPersonalQrLogin({
        workspaceId: context.workspace.id,
        id: input.id,
      }),
    ),

  list: workspaceTokenAuthAPI
    .route({
      method: "GET",
      path: "/v1/telegram-personal",
      summary: "List Telegram personal accounts",
      description:
        "Lists personal Telegram accounts connected in this workspace along with listener status, proxy summary (credentials stripped), and group/bot settings.",
      tags: ["Channels"],
    })
    .output(z.object({ data: z.array(telegramPersonalAccountResource) }))
    .errors(possibleErrorsOnListingResource)
    .handler(async ({ context }) => ({
      data: await listTelegramPersonalAccounts({
        workspaceId: context.workspace.id,
      }),
    })),

  get: workspaceTokenAuthAPI
    .route({
      method: "GET",
      path: "/v1/telegram-personal/{id}",
      summary: "Get Telegram personal account",
      description:
        "Returns details, connection health (`status` / `lastError`), proxy summary, and bot/group configuration for one connected Telegram account.",
      tags: ["Channels"],
    })
    .input(telegramPersonalAccountIdRequest.omit({ workspaceId: true }))
    .output(telegramPersonalAccountResource)
    .errors(possibleErrorsOnFindingResource)
    .handler(({ context, input }) =>
      getTelegramPersonalAccount({
        workspaceId: context.workspace.id,
        id: input.id,
      }),
    ),

  reconnect: workspaceTokenAuthAPI
    .route({
      method: "POST",
      path: "/v1/telegram-personal/{id}/reconnect",
      summary: "Reconnect Telegram personal account",
      description:
        "Restarts the MTProto update listener using the existing stored session after transient disconnections or rate limits.",
      tags: ["Channels"],
    })
    .input(telegramPersonalAccountIdRequest.omit({ workspaceId: true }))
    .output(telegramPersonalAccountResource)
    .errors(possibleErrorsOnTelegramPersonalRequest)
    .handler(({ context, input }) =>
      reconnectTelegramPersonalAccount({
        workspaceId: context.workspace.id,
        id: input.id,
      }),
    ),

  updateSettings: workspaceTokenAuthAPI
    .route({
      method: "PATCH",
      path: "/v1/telegram-personal/{id}/settings",
      summary: "Update Telegram personal bot & group settings",
      description:
        "Updates whether AI replies to bots (`aiRepliesToBots`, disabled by default) and default group/channel receive and AI trigger behavior.",
      tags: ["Channels"],
    })
    .input(telegramPersonalUpdateSettingsRequest.omit({ workspaceId: true }))
    .output(telegramPersonalAccountResource)
    .errors(possibleErrorsOnMutatingResource)
    .handler(({ context, input }) =>
      updateTelegramPersonalSettings({
        workspaceId: context.workspace.id,
        ...input,
      }),
    ),

  testProxy: workspaceTokenAuthAPI
    .route({
      method: "POST",
      path: "/v1/telegram-personal/proxy/test",
      summary: "Test Telegram personal proxy",
      description:
        "Verifies SSRF safety and TCP/SOCKS5/HTTP tunnel connectivity from this deployment to Telegram data centers using the supplied proxy URL.",
      tags: ["Channels"],
    })
    .input(telegramPersonalTestProxyRequest.omit({ workspaceId: true }))
    .output(telegramPersonalProxyTestResource)
    .errors(possibleErrorsOnTestingTelegramPersonalProxy)
    .handler(({ context, input }) =>
      testTelegramPersonalProxy({
        workspaceId: context.workspace.id,
        proxyUrl: input.proxyUrl,
        resHeaders: context.resHeaders,
      }),
    ),

  setProxy: workspaceTokenAuthAPI
    .route({
      method: "PUT",
      path: "/v1/telegram-personal/{id}/proxy",
      summary: "Set Telegram personal proxy",
      description:
        "Encrypts and saves a SOCKS5/HTTP proxy for this account (or clears it when `proxyUrl` is `null`) and restarts the listener if active.",
      tags: ["Channels"],
    })
    .input(telegramPersonalSetProxyRequest.omit({ workspaceId: true }))
    .output(telegramPersonalAccountResource)
    .errors(possibleErrorsOnSettingTelegramPersonalProxy)
    .handler(({ context, input }) =>
      setTelegramPersonalProxy({
        workspaceId: context.workspace.id,
        id: input.id,
        proxyUrl: input.proxyUrl,
        resHeaders: context.resHeaders,
      }),
    ),

  syncContacts: workspaceTokenAuthAPI
    .route({
      method: "POST",
      path: "/v1/telegram-personal/{id}/sync-contacts",
      summary: "Sync Telegram contacts",
      description:
        "Queues a background sync of Telegram contacts (`contacts.getContacts`) into the workspace CRM.",
      tags: ["Channels"],
    })
    .input(telegramPersonalAccountIdRequest.omit({ workspaceId: true }))
    .output(z.object({ queued: z.boolean() }))
    .errors(possibleErrorsOnTelegramPersonalRequest)
    .handler(({ context, input }) =>
      syncTelegramPersonalContactsNow({
        workspaceId: context.workspace.id,
        id: input.id,
      }),
    ),

  getHistorySync: workspaceTokenAuthAPI
    .route({
      method: "GET",
      path: "/v1/telegram-personal/{id}/history-sync",
      summary: "Get Telegram history sync status",
      description:
        "Returns whether 90-day 1:1 chat history sync is enabled along with progress counters of the latest `CoexistSyncRun`.",
      tags: ["Channels"],
    })
    .input(telegramPersonalAccountIdRequest.omit({ workspaceId: true }))
    .output(telegramPersonalHistorySyncResource)
    .errors(possibleErrorsOnFindingResource)
    .handler(({ context, input }) =>
      getTelegramPersonalHistorySync({
        workspaceId: context.workspace.id,
        id: input.id,
      }),
    ),

  setHistorySync: workspaceTokenAuthAPI
    .route({
      method: "PUT",
      path: "/v1/telegram-personal/{id}/history-sync",
      summary: "Start or stop Telegram 1:1 history sync",
      description:
        "Enables or stops the background 90-day 1:1 dialog & message history import and configures whether AI may read imported messages.",
      tags: ["Channels"],
    })
    .input(telegramPersonalSetHistorySyncRequest.omit({ workspaceId: true }))
    .output(telegramPersonalHistorySyncResource)
    .errors(possibleErrorsOnMutatingResource)
    .handler(({ context, input }) =>
      setTelegramPersonalHistorySync({
        workspaceId: context.workspace.id,
        id: input.id,
        enabled: input.enabled,
        aiReadsSyncedHistory: input.aiReadsSyncedHistory,
      }),
    ),

  listLiveGroups: workspaceTokenAuthAPI
    .route({
      method: "GET",
      path: "/v1/telegram-personal/{id}/groups",
      summary: "List Telegram groups and channels",
      description:
        "Fetches the live Telegram basic groups, supergroups, and broadcast channels this personal account currently belongs to.",
      tags: ["Channels"],
    })
    .input(telegramPersonalAccountIdRequest.omit({ workspaceId: true }))
    .output(z.object({ data: z.array(telegramPersonalLiveGroupResource) }))
    .errors(possibleErrorsOnReadingTelegramPersonalResource)
    .handler(async ({ context, input }) => ({
      data: await listTelegramPersonalLiveGroups({
        workspaceId: context.workspace.id,
        id: input.id,
      }),
    })),

  syncLiveGroups: workspaceTokenAuthAPI
    .route({
      method: "POST",
      path: "/v1/telegram-personal/{id}/groups/sync",
      summary: "Sync Telegram groups and channels",
      description:
        "Imports live Telegram groups, supergroups, and channels into the workspace's `channelGroups` table and creates conversation anchors.",
      tags: ["Channels"],
    })
    .input(telegramPersonalAccountIdRequest.omit({ workspaceId: true }))
    .output(z.object({ data: z.array(telegramPersonalLiveGroupResource) }))
    .errors(possibleErrorsOnTelegramPersonalRequest)
    .handler(async ({ context, input }) => ({
      data: await syncTelegramPersonalLiveGroups({
        workspaceId: context.workspace.id,
        id: input.id,
      }),
    })),

  findUser: workspaceTokenAuthAPI
    .route({
      method: "POST",
      path: "/v1/telegram-personal/{id}/find-user",
      summary: "Find Telegram user by username, id, or phone",
      description:
        "Resolves a Telegram user via `@username`, numeric user id, or E.164 phone number using this personal account's MTProto session.",
      tags: ["Channels"],
    })
    .input(telegramPersonalFindUserRequest.omit({ workspaceId: true }))
    .output(
      z.object({
        user: telegramPersonalFoundUserResource.nullable(),
      }),
    )
    .errors(possibleErrorsOnTelegramPersonalRequest)
    .handler(async ({ context, input }) => ({
      user: await findTelegramPersonalUser({
        workspaceId: context.workspace.id,
        id: input.id,
        query: input.query,
      }),
    })),

  pressCallbackButton: workspaceTokenAuthAPI
    .route({
      method: "POST",
      path: "/v1/telegram-personal/callbacks",
      summary: "Press Telegram bot callback button",
      description:
        "Triggers `messages.getBotCallbackAnswer` on Telegram for an inline callback button attached to an incoming Telegram Personal message, returning any bot toast/alert text or redirect URL.",
      tags: ["Channels"],
    })
    .input(telegramPersonalPressCallbackRequest.omit({ workspaceId: true }))
    .output(telegramPersonalCallbackAnswerResource)
    .errors(possibleErrorsOnTelegramPersonalRequest)
    .handler(({ context, input }) =>
      pressTelegramPersonalCallbackButton({
        workspaceId: context.workspace.id,
        messageId: input.messageId,
        createdAt: input.createdAt,
        callbackData: input.callbackData,
      }),
    ),

  disconnect: workspaceTokenAuthAPI
    .route({
      method: "DELETE",
      path: "/v1/telegram-personal/{id}",
      summary: "Disconnect Telegram personal account",
      description:
        "Disconnects this personal Telegram account, stops its listener, and removes its stored MTProto session.",
      successStatus: 204,
      tags: ["Channels"],
    })
    .input(telegramPersonalAccountIdRequest.omit({ workspaceId: true }))
    .errors(possibleErrorsOnDeletingResource)
    .handler(async ({ context, input }) => {
      await disconnectTelegramPersonalAccount({
        workspaceId: context.workspace.id,
        id: input.id,
      })
    }),
}
