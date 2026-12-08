import {
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core"
import {
  type GroupAiTriggerMode,
  type GroupReceiveMode,
  groupAiTriggerModes,
  groupReceiveModes,
} from "../partials/channel-group"
import {
  bigintAsString,
  sharedColumns,
  timestampConfig,
} from "../partials/shared"
import { inboxModel } from "./inbox"
import { workspaceModel } from "./workspace"

export const groupReceiveMode = pgEnum(
  "groupReceiveMode",
  groupReceiveModes.options as [GroupReceiveMode, ...GroupReceiveMode[]],
)

export const groupAiTriggerMode = pgEnum(
  "groupAiTriggerMode",
  groupAiTriggerModes.options as [GroupAiTriggerMode, ...GroupAiTriggerMode[]],
)

export const channelGroupModel = pgTable(
  "ChannelGroup",
  {
    ...sharedColumns,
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
    channel: text().notNull(),
    sourceId: text().notNull(),
    name: text().notNull(),
    avatar: text(),
    memberCount: integer().notNull().default(0),
    aiTriggerMode: groupAiTriggerMode()
      .notNull()
      .default("mention_or_prefix"),
    aiTriggerPrefixes: jsonb().$type<string[]>(),
    isAllowed: boolean().notNull().default(true),
    lastSyncedAt: timestamp(timestampConfig),
    metadata: jsonb().$type<{
      creatorId?: string | null
      adminIds?: string[]
      [x: string]: unknown
    }>(),
  },
  (table) => [
    index("ChannelGroup_workspaceId_idx").using(
      "btree",
      table.workspaceId.asc().nullsLast(),
    ),
    index("ChannelGroup_inboxId_idx").using(
      "btree",
      table.inboxId.asc().nullsLast(),
    ),
    uniqueIndex("ChannelGroup_inboxId_sourceId_key").on(
      table.inboxId,
      table.sourceId,
    ),
  ],
)
