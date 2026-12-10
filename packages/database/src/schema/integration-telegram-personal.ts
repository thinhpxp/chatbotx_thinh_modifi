import {
  boolean,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core"
import {
  DEFAULT_GROUP_AI_TRIGGER_PREFIXES,
  type GroupAiTriggerMode,
  type GroupReceiveMode,
} from "../partials/channel-group"
import {
  bigintAsString,
  sharedColumns,
  timestampConfig,
} from "../partials/shared"
import { groupAiTriggerMode, groupReceiveMode } from "./channel-group"
import { inboxModel } from "./inbox"
import { workspaceModel } from "./workspace"

/**
 * A personal Telegram account connected via MTProto QR (+ optional 2FA).
 * `auth` stores encrypted `session` (`stringSession`, `apiId`, `apiHash`)
 * and optional encrypted `proxy` URL. The public connection status lives on
 * the mirrored `Connection` row.
 */
export const integrationTelegramPersonalModel = pgTable(
  "IntegrationTelegramPersonal",
  {
    ...sharedColumns,
    auth: jsonb().$type<{ [x: string]: unknown }>().notNull(),
    /** The account's own Telegram numeric user id (stringified). */
    telegramUserId: text().notNull(),
    name: text().notNull(),
    username: text(),
    avatar: text(),
    phoneNumber: text(),
    /** Why the MTProto listener last stopped; cleared on reconnect. */
    lastError: text(),
    lastConnectedAt: timestamp(timestampConfig),
    /** Old 1:1 message sync is on (`CoexistSyncRun` with channel `telegramPersonal`). */
    coexistEnabled: boolean().notNull().default(false),
    /** When false, AI ignores imported history messages. */
    coexistAiReadsSyncedHistory: boolean().notNull().default(false),
    /**
     * Bot DMs & Telegram service notifications (e.g. `777000`) still arrive in
     * the inbox; AI replies stay off by default to avoid bot-to-bot loops.
     */
    aiRepliesToBots: boolean().notNull().default(false),
    /** Group / supergroup / channel receive policy for this account. */
    groupReceiveMode: groupReceiveMode()
      .$type<GroupReceiveMode>()
      .notNull()
      .default("all"),
    /** Default automation trigger mode inside allowed Telegram groups. */
    groupAiTriggerMode: groupAiTriggerMode()
      .$type<GroupAiTriggerMode>()
      .notNull()
      .default("mention_or_prefix"),
    /** Command prefixes that trigger AI/automation in groups without @mention. */
    groupAiTriggerPrefixes: jsonb()
      .$type<string[]>()
      .notNull()
      .default([...DEFAULT_GROUP_AI_TRIGGER_PREFIXES]),
    workspaceId: bigintAsString()
      .notNull()
      .references(() => workspaceModel.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    inboxId: bigintAsString()
      .notNull()
      .references(() => inboxModel.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
  },
  (table) => [
    index("IntegrationTelegramPersonal_workspaceId_idx").using(
      "btree",
      table.workspaceId.asc().nullsLast(),
    ),
    uniqueIndex("IntegrationTelegramPersonal_inboxId_key").using(
      "btree",
      table.inboxId.asc().nullsLast(),
    ),
    uniqueIndex("IntegrationTelegramPersonal_telegramUserId_key").using(
      "btree",
      table.telegramUserId.asc().nullsLast(),
    ),
  ],
)
