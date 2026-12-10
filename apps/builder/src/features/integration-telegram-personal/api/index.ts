import { zodBigintAsString } from "@chatbotx.io/utils"
import { z } from "zod"
import { assertWorkspaceSuperAdmin } from "@/lib/auth/assert-workspace-super-admin"
import { workspaceAuthorizedMidddleware } from "@/middlewares/auth"
import { authorizedAPI } from "@/orpc"
import {
  cancelTelegramPersonalQrLogin,
  getTelegramPersonalHistorySync,
  getTelegramPersonalQrLogin,
  listTelegramPersonalAccounts,
  listTelegramPersonalLiveGroups,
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
  telegramPersonalHistorySyncResource,
  telegramPersonalLiveGroupResource,
  telegramPersonalProxyTestResource,
  telegramPersonalQrLoginResource,
} from "../schema/resource"

const workspaceRequest = z.object({ workspaceId: zodBigintAsString() })

export const telegramPersonalAPI = {
  list: authorizedAPI
    .route({
      method: "GET",
      path: "/workspaces/{workspaceId}/telegram-personal",
      summary: "List Telegram personal accounts",
      tags: ["Telegram personal"],
    })
    .input(workspaceRequest)
    .use(workspaceAuthorizedMidddleware, (input) => input.workspaceId)
    .output(z.object({ data: z.array(telegramPersonalAccountResource) }))
    .handler(async ({ input }) => ({
      data: await listTelegramPersonalAccounts({
        workspaceId: input.workspaceId,
      }),
    })),

  startQrLogin: authorizedAPI
    .route({
      method: "POST",
      path: "/workspaces/{workspaceId}/telegram-personal/qr-logins",
      summary: "Start Telegram personal QR login",
      tags: ["Telegram personal"],
    })
    .input(telegramPersonalStartQrLoginRequest)
    .use(workspaceAuthorizedMidddleware, (input) => input.workspaceId)
    .output(telegramPersonalQrLoginResource)
    .handler(async ({ input, context }) => {
      await assertWorkspaceSuperAdmin(input.workspaceId)
      return await startTelegramPersonalQrLogin({
        workspaceId: input.workspaceId,
        user: context.user,
        accountId: input.accountId,
      })
    }),

  getQrLogin: authorizedAPI
    .route({
      method: "GET",
      path: "/workspaces/{workspaceId}/telegram-personal/qr-logins/{id}",
      summary: "Get Telegram personal QR login",
      tags: ["Telegram personal"],
    })
    .input(telegramPersonalQrLoginIdRequest)
    .use(workspaceAuthorizedMidddleware, (input) => input.workspaceId)
    .output(telegramPersonalQrLoginResource)
    .handler(
      async ({ input }) =>
        await getTelegramPersonalQrLogin({
          workspaceId: input.workspaceId,
          id: input.id,
        }),
    ),

  submitQrPassword: authorizedAPI
    .route({
      method: "POST",
      path: "/workspaces/{workspaceId}/telegram-personal/qr-logins/{id}/password",
      summary: "Submit Telegram 2FA password for QR login",
      tags: ["Telegram personal"],
    })
    .input(telegramPersonalSubmitPasswordRequest)
    .use(workspaceAuthorizedMidddleware, (input) => input.workspaceId)
    .output(telegramPersonalQrLoginResource)
    .handler(
      async ({ input }) =>
        await submitTelegramPersonalQrPassword({
          workspaceId: input.workspaceId,
          id: input.id,
          password: input.password,
        }),
    ),

  cancelQrLogin: authorizedAPI
    .route({
      method: "POST",
      path: "/workspaces/{workspaceId}/telegram-personal/qr-logins/{id}/cancel",
      summary: "Cancel Telegram personal QR login",
      tags: ["Telegram personal"],
    })
    .input(telegramPersonalQrLoginIdRequest)
    .use(workspaceAuthorizedMidddleware, (input) => input.workspaceId)
    .output(telegramPersonalQrLoginResource)
    .handler(
      async ({ input }) =>
        await cancelTelegramPersonalQrLogin({
          workspaceId: input.workspaceId,
          id: input.id,
        }),
    ),

  reconnect: authorizedAPI
    .route({
      method: "POST",
      path: "/workspaces/{workspaceId}/telegram-personal/{id}/reconnect",
      summary: "Reconnect a Telegram personal account",
      tags: ["Telegram personal"],
    })
    .input(telegramPersonalAccountIdRequest)
    .use(workspaceAuthorizedMidddleware, (input) => input.workspaceId)
    .output(telegramPersonalAccountResource)
    .handler(async ({ input }) => {
      await assertWorkspaceSuperAdmin(input.workspaceId)
      return await reconnectTelegramPersonalAccount({
        workspaceId: input.workspaceId,
        id: input.id,
      })
    }),

  updateSettings: authorizedAPI
    .route({
      method: "PATCH",
      path: "/workspaces/{workspaceId}/telegram-personal/{id}/settings",
      summary: "Update Telegram personal settings",
      tags: ["Telegram personal"],
    })
    .input(telegramPersonalUpdateSettingsRequest)
    .use(workspaceAuthorizedMidddleware, (input) => input.workspaceId)
    .output(telegramPersonalAccountResource)
    .handler(async ({ input }) => {
      await assertWorkspaceSuperAdmin(input.workspaceId)
      return await updateTelegramPersonalSettings(input)
    }),

  testProxy: authorizedAPI
    .route({
      method: "POST",
      path: "/workspaces/{workspaceId}/telegram-personal/proxy/test",
      summary: "Test a Telegram personal proxy",
      tags: ["Telegram personal"],
    })
    .input(telegramPersonalTestProxyRequest)
    .use(workspaceAuthorizedMidddleware, (input) => input.workspaceId)
    .output(telegramPersonalProxyTestResource)
    .handler(async ({ input }) => {
      await assertWorkspaceSuperAdmin(input.workspaceId)
      return await testTelegramPersonalProxy({
        workspaceId: input.workspaceId,
        proxyUrl: input.proxyUrl,
      })
    }),

  setProxy: authorizedAPI
    .route({
      method: "PUT",
      path: "/workspaces/{workspaceId}/telegram-personal/{id}/proxy",
      summary: "Set or remove a Telegram personal proxy",
      tags: ["Telegram personal"],
    })
    .input(telegramPersonalSetProxyRequest)
    .use(workspaceAuthorizedMidddleware, (input) => input.workspaceId)
    .output(telegramPersonalAccountResource)
    .handler(async ({ input }) => {
      await assertWorkspaceSuperAdmin(input.workspaceId)
      return await setTelegramPersonalProxy(input)
    }),

  syncContacts: authorizedAPI
    .route({
      method: "POST",
      path: "/workspaces/{workspaceId}/telegram-personal/{id}/sync-contacts",
      summary: "Sync Telegram contacts",
      tags: ["Telegram personal"],
    })
    .input(telegramPersonalAccountIdRequest)
    .use(workspaceAuthorizedMidddleware, (input) => input.workspaceId)
    .output(z.object({ queued: z.boolean() }))
    .handler(async ({ input }) => {
      await assertWorkspaceSuperAdmin(input.workspaceId)
      return await syncTelegramPersonalContactsNow(input)
    }),

  getHistorySync: authorizedAPI
    .route({
      method: "GET",
      path: "/workspaces/{workspaceId}/telegram-personal/{id}/history-sync",
      summary: "Get Telegram history sync status",
      tags: ["Telegram personal"],
    })
    .input(telegramPersonalAccountIdRequest)
    .use(workspaceAuthorizedMidddleware, (input) => input.workspaceId)
    .output(telegramPersonalHistorySyncResource)
    .handler(async ({ input }) => await getTelegramPersonalHistorySync(input)),

  setHistorySync: authorizedAPI
    .route({
      method: "PUT",
      path: "/workspaces/{workspaceId}/telegram-personal/{id}/history-sync",
      summary: "Start or stop Telegram history sync",
      tags: ["Telegram personal"],
    })
    .input(telegramPersonalSetHistorySyncRequest)
    .use(workspaceAuthorizedMidddleware, (input) => input.workspaceId)
    .output(telegramPersonalHistorySyncResource)
    .handler(async ({ input }) => {
      await assertWorkspaceSuperAdmin(input.workspaceId)
      return await setTelegramPersonalHistorySync(input)
    }),

  listLiveGroups: authorizedAPI
    .route({
      method: "GET",
      path: "/workspaces/{workspaceId}/telegram-personal/{id}/groups",
      summary: "List Telegram groups and channels",
      tags: ["Telegram personal"],
    })
    .input(telegramPersonalAccountIdRequest)
    .use(workspaceAuthorizedMidddleware, (input) => input.workspaceId)
    .output(z.object({ data: z.array(telegramPersonalLiveGroupResource) }))
    .handler(async ({ input }) => ({
      data: await listTelegramPersonalLiveGroups(input),
    })),

  syncLiveGroups: authorizedAPI
    .route({
      method: "POST",
      path: "/workspaces/{workspaceId}/telegram-personal/{id}/groups/sync",
      summary: "Sync Telegram groups and channels",
      tags: ["Telegram personal"],
    })
    .input(telegramPersonalAccountIdRequest)
    .use(workspaceAuthorizedMidddleware, (input) => input.workspaceId)
    .output(z.object({ data: z.array(telegramPersonalLiveGroupResource) }))
    .handler(async ({ input }) => {
      await assertWorkspaceSuperAdmin(input.workspaceId)
      return { data: await syncTelegramPersonalLiveGroups(input) }
    }),
}
