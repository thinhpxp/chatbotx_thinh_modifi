import type { DatabaseClient } from "@chatbotx.io/database/client"
import {
  and,
  db,
  eq,
  exists,
  findOrFail,
  inArray,
  isUniqueViolationError,
  type SQL,
  sql,
} from "@chatbotx.io/database/client"
import {
  ACTIVE_CONNECTION_STATUSES,
  type ConnectionStatus,
  channelTypes,
  contactSources,
  type GroupAiTriggerMode,
  type GroupReceiveMode,
  integrationTypes,
} from "@chatbotx.io/database/partials"
import { connectionRepository } from "@chatbotx.io/database/repositories"
import {
  CONTACT_INBOX_SOURCE_ID_KEY,
  connectionModel,
  contactInboxModel,
  contactModel,
  integrationTelegramPersonalModel,
} from "@chatbotx.io/database/schema"
import type { IntegrationTelegramPersonalModel } from "@chatbotx.io/database/types"
import type { AuthValue } from "@chatbotx.io/sdk"
import { BaseService } from "../base.service"
import { coexistService } from "../coexist/service"
import {
  CONNECTION_STORE_BINDINGS,
  type ConnectionQuotaConsumption,
  upsertConnectionRow,
  withQuotaCompensation,
} from "../connection"
import { connectionStateService } from "../connection/state-service"
import {
  CONTACT_ALREADY_ON_INBOX_MESSAGE,
  createContactWithInbox,
} from "../contact/create-with-inbox"
import { contactInboxService } from "../contact-inbox/service"
import {
  ChatbotXException,
  channelDuplicatedException,
  notFoundException,
} from "../errors"
import { inboxService } from "../inbox/service"
import { logger } from "../logger"
import { platformCredentialService } from "../platform-credential/service"

export type TelegramPersonalEncryptedProxy = Record<string, unknown>

export type TelegramPersonalIntegrationAuth = {
  authType: "custom"
  telegramUserId: string
  session: Record<string, unknown>
  proxy?: TelegramPersonalEncryptedProxy
}

export type TelegramPersonalProfile = {
  displayName: string
  username: string | null
  avatar: string | null
  phoneNumber: string | null
}

export const telegramPersonalListenerErrors = {
  sessionExpired: "session_expired",
  floodWait: "flood_wait",
  proxyUnreachable: "proxy_unreachable",
  connectionError: "connection_error",
} as const
export type TelegramPersonalListenerError =
  (typeof telegramPersonalListenerErrors)[keyof typeof telegramPersonalListenerErrors]

const TELEGRAM_USER_ID_UNIQUE_CONSTRAINT =
  "IntegrationTelegramPersonal_telegramUserId_key"

export type TelegramPersonalAccountWithStatus = Pick<
  IntegrationTelegramPersonalModel,
  | "id"
  | "inboxId"
  | "telegramUserId"
  | "name"
  | "username"
  | "avatar"
  | "phoneNumber"
  | "lastConnectedAt"
  | "createdAt"
  | "aiRepliesToBots"
  | "groupReceiveMode"
  | "groupAiTriggerMode"
  | "groupAiTriggerPrefixes"
> & {
  lastError: TelegramPersonalListenerError | null
  status: ConnectionStatus
  proxy: TelegramPersonalEncryptedProxy | null
}

export type TelegramPersonalListenTarget = Pick<
  IntegrationTelegramPersonalModel,
  "id" | "workspaceId" | "inboxId" | "telegramUserId" | "auth"
>

const keepStoredProxy = (auth: TelegramPersonalIntegrationAuth): SQL =>
  sql`(CASE WHEN ${integrationTelegramPersonalModel.auth} ? 'proxy'
    THEN jsonb_build_object('proxy', ${integrationTelegramPersonalModel.auth} -> 'proxy')
    ELSE '{}'::jsonb END) || ${JSON.stringify(auth)}::jsonb`

const activeConnectionExists = () =>
  exists(
    db
      .select({ id: connectionModel.id })
      .from(connectionModel)
      .where(
        and(
          eq(
            connectionModel.workspaceId,
            integrationTelegramPersonalModel.workspaceId,
          ),
          eq(connectionModel.provider, integrationTypes.enum.telegramPersonal),
          eq(
            connectionModel.sourceId,
            integrationTelegramPersonalModel.telegramUserId,
          ),
          inArray(connectionModel.status, [...ACTIVE_CONNECTION_STATUSES]),
        ),
      ),
  )

class IntegrationTelegramPersonalService extends BaseService {
  async listListenTargets(props: {
    limit: number
  }): Promise<TelegramPersonalListenTarget[]> {
    return await db
      .select({
        id: integrationTelegramPersonalModel.id,
        workspaceId: integrationTelegramPersonalModel.workspaceId,
        inboxId: integrationTelegramPersonalModel.inboxId,
        telegramUserId: integrationTelegramPersonalModel.telegramUserId,
        auth: integrationTelegramPersonalModel.auth,
      })
      .from(integrationTelegramPersonalModel)
      .where(activeConnectionExists())
      .orderBy(integrationTelegramPersonalModel.id)
      .limit(props.limit)
  }

  async listByWorkspace(props: {
    workspaceId: string
  }): Promise<IntegrationTelegramPersonalModel[]> {
    return await db.query.integrationTelegramPersonalModel.findMany({
      where: { workspaceId: props.workspaceId },
      orderBy: { createdAt: "asc" },
    })
  }

  async listWithStatus(props: {
    workspaceId: string
    id?: string
  }): Promise<TelegramPersonalAccountWithStatus[]> {
    const rows = await db
      .select({
        id: integrationTelegramPersonalModel.id,
        inboxId: integrationTelegramPersonalModel.inboxId,
        telegramUserId: integrationTelegramPersonalModel.telegramUserId,
        name: integrationTelegramPersonalModel.name,
        username: integrationTelegramPersonalModel.username,
        avatar: integrationTelegramPersonalModel.avatar,
        phoneNumber: integrationTelegramPersonalModel.phoneNumber,
        lastError: integrationTelegramPersonalModel.lastError,
        lastConnectedAt: integrationTelegramPersonalModel.lastConnectedAt,
        createdAt: integrationTelegramPersonalModel.createdAt,
        aiRepliesToBots: integrationTelegramPersonalModel.aiRepliesToBots,
        groupReceiveMode: integrationTelegramPersonalModel.groupReceiveMode,
        groupAiTriggerMode: integrationTelegramPersonalModel.groupAiTriggerMode,
        groupAiTriggerPrefixes:
          integrationTelegramPersonalModel.groupAiTriggerPrefixes,
        status: connectionModel.status,
        proxy: sql<TelegramPersonalEncryptedProxy | null>`${integrationTelegramPersonalModel.auth} -> 'proxy'`,
      })
      .from(integrationTelegramPersonalModel)
      .leftJoin(
        connectionModel,
        and(
          eq(
            connectionModel.workspaceId,
            integrationTelegramPersonalModel.workspaceId,
          ),
          eq(connectionModel.provider, integrationTypes.enum.telegramPersonal),
          eq(
            connectionModel.sourceId,
            integrationTelegramPersonalModel.telegramUserId,
          ),
        ),
      )
      .where(
        and(
          eq(integrationTelegramPersonalModel.workspaceId, props.workspaceId),
          ...(props.id
            ? [eq(integrationTelegramPersonalModel.id, props.id)]
            : []),
        ),
      )
      .orderBy(integrationTelegramPersonalModel.createdAt)
    return rows.map((row) => ({
      ...row,
      lastError: row.lastError as TelegramPersonalListenerError | null,
      status: row.status ?? "disconnected",
    }))
  }

  async getWithStatus(props: {
    workspaceId: string
    id: string
  }): Promise<TelegramPersonalAccountWithStatus> {
    const [row] = await this.listWithStatus(props)
    if (!row) {
      throw notFoundException("Telegram personal account not found")
    }
    return row
  }

  findById(props: { id: string; workspaceId: string }) {
    return findOrFail({
      table: integrationTelegramPersonalModel,
      where: { id: props.id, workspaceId: props.workspaceId },
      message: "Telegram personal account not found",
    })
  }

  private async findActive(
    where: SQL | undefined,
  ): Promise<IntegrationTelegramPersonalModel> {
    const [row] = await db
      .select()
      .from(integrationTelegramPersonalModel)
      .where(and(where, activeConnectionExists()))
      .limit(1)
    if (!row) {
      throw notFoundException(
        "Telegram personal account not found or not connected",
      )
    }
    return row
  }

  findActiveById(props: { id: string; workspaceId: string }) {
    return this.findActive(
      and(
        eq(integrationTelegramPersonalModel.id, props.id),
        eq(integrationTelegramPersonalModel.workspaceId, props.workspaceId),
      ),
    )
  }

  findByInboxIdForWorkspace(props: { inboxId: string; workspaceId: string }) {
    return this.findActive(
      and(
        eq(integrationTelegramPersonalModel.inboxId, props.inboxId),
        eq(integrationTelegramPersonalModel.workspaceId, props.workspaceId),
      ),
    )
  }

  async findByTelegramUserId(
    telegramUserId: string,
  ): Promise<IntegrationTelegramPersonalModel | null> {
    const row = await db.query.integrationTelegramPersonalModel.findFirst({
      where: { telegramUserId },
    })
    return row ?? null
  }

  async connectFromQr(input: {
    workspaceId: string
    ownerId: string
    actorUserId: string
    telegramUserId: string
    auth: TelegramPersonalIntegrationAuth
    profile: TelegramPersonalProfile
  }): Promise<{
    integrationId: string
    inboxId: string
    reconnected: boolean
  }> {
    const existing = await this.findByTelegramUserId(input.telegramUserId)
    if (existing && existing.workspaceId !== input.workspaceId) {
      throw channelDuplicatedException()
    }
    if (existing) {
      await this.replaceSession({ row: existing, ...input })
      return {
        integrationId: existing.id,
        inboxId: existing.inboxId,
        reconnected: true,
      }
    }
    try {
      return { ...(await this.connectNew(input)), reconnected: false }
    } catch (error) {
      if (isUniqueViolationError(error, TELEGRAM_USER_ID_UNIQUE_CONSTRAINT)) {
        throw channelDuplicatedException()
      }
      throw error
    }
  }

  private async replaceSession(input: {
    row: IntegrationTelegramPersonalModel
    auth: TelegramPersonalIntegrationAuth
    profile: TelegramPersonalProfile
  }): Promise<void> {
    const { row, auth, profile } = input
    await connectionStateService.commitReconnect({
      inboxId: row.inboxId,
      workspaceId: row.workspaceId,
      auth: auth as AuthValue,
      writeAuth: async (tx) => {
        await tx
          .update(integrationTelegramPersonalModel)
          .set({
            auth: keepStoredProxy(auth),
            name: profile.displayName,
            username: profile.username,
            avatar: profile.avatar,
            phoneNumber: profile.phoneNumber,
            lastError: null,
          })
          .where(
            and(
              eq(integrationTelegramPersonalModel.id, row.id),
              eq(integrationTelegramPersonalModel.workspaceId, row.workspaceId),
            ),
          )
      },
    })
  }

  private async connectNew(input: {
    workspaceId: string
    ownerId: string
    actorUserId: string
    telegramUserId: string
    auth: TelegramPersonalIntegrationAuth
    profile: TelegramPersonalProfile
  }): Promise<{ integrationId: string; inboxId: string }> {
    const { workspaceId, ownerId, telegramUserId, auth, profile } = input
    const quotaConsumption: ConnectionQuotaConsumption = {
      consumed: false,
      workspaceUsageIncremented: false,
    }
    return await withQuotaCompensation(
      {
        ownerId,
        quotaConsumption,
        context: { provider: "telegramPersonal" },
      },
      () =>
        db.transaction(async (tx) => {
          if (
            await inboxService.isConnected({
              tx,
              channel: integrationTypes.enum.telegramPersonal,
              sourceId: telegramUserId,
              workspaceId,
            })
          ) {
            throw channelDuplicatedException()
          }
          const existingConnection =
            await connectionRepository.findByProviderSourceId(
              {
                workspaceId,
                provider: "telegramPersonal",
                sourceId: telegramUserId,
              },
              tx,
            )
          const { inbox } = await inboxService.create({
            tx,
            ownerId,
            data: {
              workspaceId,
              name: profile.displayName,
              channel: integrationTypes.enum.telegramPersonal,
              sourceId: telegramUserId,
            },
            skipQuota: true,
          })
          await upsertConnectionRow({
            tx,
            workspaceId,
            provider: "telegramPersonal",
            kind: "channel",
            descriptor: {
              sourceId: telegramUserId,
              displayName: profile.displayName,
            },
            auth: auth as AuthValue,
            extraConfig: {},
            existing: existingConnection,
            store: CONNECTION_STORE_BINDINGS.telegramPersonal as NonNullable<
              (typeof CONNECTION_STORE_BINDINGS)["telegramPersonal"]
            >,
            ownerId,
            quotaConsumption,
            actorUserId: input.actorUserId,
            inboxId: inbox.id,
          })
          const [integration] = await tx
            .update(integrationTelegramPersonalModel)
            .set({
              name: profile.displayName,
              username: profile.username,
              avatar: profile.avatar,
              phoneNumber: profile.phoneNumber,
              lastError: null,
            })
            .where(
              and(
                eq(integrationTelegramPersonalModel.inboxId, inbox.id),
                eq(integrationTelegramPersonalModel.workspaceId, workspaceId),
              ),
            )
            .returning({ id: integrationTelegramPersonalModel.id })
          if (!integration) {
            throw new Error(
              `integrationTelegramPersonalService.connect: row missing for inbox ${inbox.id}`,
            )
          }
          return { integrationId: integration.id, inboxId: inbox.id }
        }),
    )
  }

  async reactivate(props: { id: string; workspaceId: string }): Promise<void> {
    const row = await this.findById(props)
    await connectionStateService.commitReconnect({
      inboxId: row.inboxId,
      workspaceId: row.workspaceId,
      auth: row.auth as AuthValue,
      writeAuth: async (tx) => {
        await tx
          .update(integrationTelegramPersonalModel)
          .set({ lastError: null })
          .where(
            and(
              eq(integrationTelegramPersonalModel.id, row.id),
              eq(integrationTelegramPersonalModel.workspaceId, row.workspaceId),
            ),
          )
      },
    })
  }

  async markListening(props: { id: string; workspaceId: string }) {
    await db
      .update(integrationTelegramPersonalModel)
      .set({ lastError: null, lastConnectedAt: new Date() })
      .where(
        and(
          eq(integrationTelegramPersonalModel.id, props.id),
          eq(integrationTelegramPersonalModel.workspaceId, props.workspaceId),
        ),
      )
  }

  async markListenerStopped(props: {
    id: string
    workspaceId: string
    error: TelegramPersonalListenerError
  }): Promise<void> {
    const [row] = await db
      .update(integrationTelegramPersonalModel)
      .set({ lastError: props.error })
      .where(
        and(
          eq(integrationTelegramPersonalModel.id, props.id),
          eq(integrationTelegramPersonalModel.workspaceId, props.workspaceId),
        ),
      )
      .returning({
        telegramUserId: integrationTelegramPersonalModel.telegramUserId,
      })
    if (!row) {
      logger.warn(
        { integrationId: props.id, workspaceId: props.workspaceId },
        "Telegram personal listener stopped for a missing account",
      )
      return
    }
    await connectionStateService.markUnhealthyByIdentifier({
      provider: "telegramPersonal",
      identifier: row.telegramUserId,
      workspaceId: props.workspaceId,
      reason:
        props.error === telegramPersonalListenerErrors.proxyUnreachable
          ? "verify_failed"
          : "token_revoked",
    })
  }

  async setProxy(props: {
    workspaceId: string
    id: string
    proxy: TelegramPersonalEncryptedProxy | null
  }): Promise<void> {
    const where = and(
      eq(integrationTelegramPersonalModel.id, props.id),
      eq(integrationTelegramPersonalModel.workspaceId, props.workspaceId),
    )
    const [row] = await db
      .update(integrationTelegramPersonalModel)
      .set({
        auth: props.proxy
          ? sql`${integrationTelegramPersonalModel.auth} || jsonb_build_object('proxy', ${JSON.stringify(props.proxy)}::jsonb)`
          : sql`${integrationTelegramPersonalModel.auth} - 'proxy'`,
      })
      .where(where)
      .returning({ lastError: integrationTelegramPersonalModel.lastError })
    if (!row) {
      throw notFoundException("Telegram personal account not found")
    }
    if (row.lastError === telegramPersonalListenerErrors.proxyUnreachable) {
      await this.reactivate({ id: props.id, workspaceId: props.workspaceId })
    }
  }

  async markSessionExpired(props: {
    id: string
    workspaceId: string
  }): Promise<void> {
    await this.markListenerStopped({
      ...props,
      error: telegramPersonalListenerErrors.sessionExpired,
    })
  }

  async disconnect(input: {
    workspaceId: string
    id: string
    ownerId: string
    tx?: DatabaseClient
  }): Promise<void> {
    const run = async (client: DatabaseClient) => {
      const [row] = await client
        .delete(integrationTelegramPersonalModel)
        .where(
          and(
            eq(integrationTelegramPersonalModel.id, input.id),
            eq(integrationTelegramPersonalModel.workspaceId, input.workspaceId),
          ),
        )
        .returning({ inboxId: integrationTelegramPersonalModel.inboxId })
      if (!row) {
        throw notFoundException("Telegram personal account not found")
      }
      await coexistService.tearDownForIntegration({
        workspaceId: input.workspaceId,
        integrationId: input.id,
        channel: "telegramPersonal",
        currentError: "Integration disconnected",
        tx: client,
      })
      await connectionStateService.disconnectInbox({
        inboxId: row.inboxId,
        workspaceId: input.workspaceId,
        ownerId: input.ownerId,
        tx: client,
      })
    }
    if (input.tx) {
      await run(input.tx)
      return
    }
    await db.transaction(run)
  }

  async findOrCreateContact(input: {
    workspaceId: string
    inboxId: string
    telegramUserId: string
    firstName?: string
    lastName?: string
    username?: string | null
    phoneE164?: string
    avatar?: string | null
  }): Promise<{ contactId: string; contactInboxId: string; isNew: boolean }> {
    const findExisting = async () => {
      const row = await contactInboxService.findLatestBySource({
        inboxId: input.inboxId,
        sourceId: input.telegramUserId,
        workspaceId: input.workspaceId,
      })
      return row
        ? { contactId: row.contactId, contactInboxId: row.id, isNew: false }
        : null
    }
    const existing = await findExisting()
    if (existing) {
      return existing
    }
    try {
      const { contact, contactInbox } = await createContactWithInbox({
        workspaceId: input.workspaceId,
        source: contactSources.enum.direct,
        phoneUniqueness: "inbox",
        input: {
          inboxId: input.inboxId,
          channel: channelTypes.enum.telegramPersonal,
          contactId: input.telegramUserId,
          phoneNumber: input.phoneE164,
          email: "",
          gender: "unknown",
          firstName: input.firstName,
          lastName: input.lastName,
        },
      })
      if (input.username) {
        await db
          .update(contactInboxModel)
          .set({ sourceUsername: input.username, updatedAt: new Date() })
          .where(eq(contactInboxModel.id, contactInbox.id))
      }
      if (input.avatar) {
        await db
          .update(contactModel)
          .set({ avatar: input.avatar, updatedAt: new Date() })
          .where(eq(contactModel.id, contact.id))
      }
      return {
        contactId: contact.id,
        contactInboxId: contactInbox.id,
        isNew: true,
      }
    } catch (error) {
      const isRace =
        isUniqueViolationError(error, CONTACT_INBOX_SOURCE_ID_KEY) ||
        (error instanceof ChatbotXException &&
          error.message === CONTACT_ALREADY_ON_INBOX_MESSAGE)
      const winner = isRace ? await findExisting() : null
      if (winner) {
        return winner
      }
      throw error
    }
  }

  async syncContactsBulk(input: {
    workspaceId: string
    inboxId: string
    contacts: Array<{
      sourceId: string
      firstName: string | null
      lastName: string | null
      username: string | null
      phoneNumber: string | null
      avatar?: string | null
    }>
  }): Promise<{ created: number; updated: number }> {
    let created = 0
    let updated = 0
    for (const item of input.contacts) {
      const res = await this.findOrCreateContact({
        workspaceId: input.workspaceId,
        inboxId: input.inboxId,
        telegramUserId: item.sourceId,
        firstName: item.firstName ?? undefined,
        lastName: item.lastName ?? undefined,
        username: item.username,
        phoneE164: item.phoneNumber ?? undefined,
        avatar: item.avatar,
      })
      if (res.isNew) {
        created += 1
      } else {
        updated += 1
        const contact = await db.query.contactModel.findFirst({
          columns: { avatar: true },
          where: { id: res.contactId, workspaceId: input.workspaceId },
        })
        if (contact && item.avatar && !contact.avatar) {
          await db
            .update(contactModel)
            .set({ avatar: item.avatar, updatedAt: new Date() })
            .where(eq(contactModel.id, res.contactId))
        }
      }
    }
    return { created, updated }
  }

  async updateSettings(props: {
    workspaceId: string
    integrationId: string
    aiRepliesToBots?: boolean
    groupReceiveMode?: GroupReceiveMode
    groupAiTriggerMode?: GroupAiTriggerMode
    groupAiTriggerPrefixes?: string[]
  }): Promise<TelegramPersonalAccountWithStatus> {
    const patch: Partial<typeof integrationTelegramPersonalModel.$inferInsert> =
      {
        updatedAt: new Date(),
      }
    if (props.aiRepliesToBots !== undefined) {
      patch.aiRepliesToBots = props.aiRepliesToBots
    }
    if (props.groupReceiveMode !== undefined) {
      patch.groupReceiveMode = props.groupReceiveMode
    }
    if (props.groupAiTriggerMode !== undefined) {
      patch.groupAiTriggerMode = props.groupAiTriggerMode
    }
    if (props.groupAiTriggerPrefixes !== undefined) {
      patch.groupAiTriggerPrefixes = props.groupAiTriggerPrefixes
    }
    const [updated] = await db
      .update(integrationTelegramPersonalModel)
      .set(patch)
      .where(
        and(
          eq(integrationTelegramPersonalModel.workspaceId, props.workspaceId),
          eq(integrationTelegramPersonalModel.id, props.integrationId),
        ),
      )
      .returning({ id: integrationTelegramPersonalModel.id })
    if (!updated) {
      throw notFoundException("Telegram personal account not found")
    }
    return await this.getWithStatus({
      workspaceId: props.workspaceId,
      id: updated.id,
    })
  }

  async countByWorkspace(workspaceId: string): Promise<number> {
    const [row] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(integrationTelegramPersonalModel)
      .where(eq(integrationTelegramPersonalModel.workspaceId, workspaceId))
    return row?.count ?? 0
  }

  /**
   * Resolves API ID & API Hash configured by the reseller/platform owner in
   * `PlatformCredential` (`type: "telegramPersonal"`), falling back to optional
   * process env vars (`TELEGRAM_PERSONAL_API_ID` / `HASH`) for self-hosted ops.
   */
  async resolveAppCredentials(
    ownerId: string,
  ): Promise<{ apiId: number; apiHash: string } | null> {
    const cred =
      await platformCredentialService.resolveForOwner<"telegramPersonal">({
        ownerId,
        type: "telegramPersonal",
      })
    if (cred) {
      const apiId = Number(cred.config.apiId)
      const apiHash = cred.config.apiHash.trim()
      if (Number.isInteger(apiId) && apiId > 0 && apiHash) {
        return { apiId, apiHash }
      }
    }
    const envApiId = Number(process.env.TELEGRAM_PERSONAL_API_ID ?? "")
    const envApiHash = (process.env.TELEGRAM_PERSONAL_API_HASH ?? "").trim()
    if (Number.isInteger(envApiId) && envApiId > 0 && envApiHash) {
      return { apiId: envApiId, apiHash: envApiHash }
    }
    return null
  }
}

export const integrationTelegramPersonalService =
  new IntegrationTelegramPersonalService()
