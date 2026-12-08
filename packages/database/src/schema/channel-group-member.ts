import { sql } from "drizzle-orm"
import {
  index,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core"
import {
  type ChannelGroupMemberRole,
  channelGroupMemberRoles,
} from "../partials/channel-group"
import {
  bigintAsString,
  sharedColumns,
  timestampConfig,
} from "../partials/shared"
import { channelGroupModel } from "./channel-group"
import { contactModel } from "./contact"
import { workspaceModel } from "./workspace"

export const channelGroupMemberRole = pgEnum(
  "channelGroupMemberRole",
  channelGroupMemberRoles.options as [
    ChannelGroupMemberRole,
    ...ChannelGroupMemberRole[],
  ],
)

export const channelGroupMemberModel = pgTable(
  "ChannelGroupMember",
  {
    ...sharedColumns,
    workspaceId: bigintAsString()
      .notNull()
      .references(() => workspaceModel.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    groupId: bigintAsString()
      .notNull()
      .references(() => channelGroupModel.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    externalUserId: text().notNull(),
    displayName: text().notNull(),
    zaloName: text(),
    avatar: text(),
    role: channelGroupMemberRole().notNull().default("member"),
    linkedContactId: bigintAsString().references(() => contactModel.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    lastSeenAt: timestamp(timestampConfig),
    leftAt: timestamp(timestampConfig),
  },
  (table) => [
    index("ChannelGroupMember_workspaceId_idx").using(
      "btree",
      table.workspaceId.asc().nullsLast(),
    ),
    index("ChannelGroupMember_groupId_idx").using(
      "btree",
      table.groupId.asc().nullsLast(),
    ),
    uniqueIndex("ChannelGroupMember_groupId_externalUserId_key").on(
      table.groupId,
      table.externalUserId,
    ),
    index("ChannelGroupMember_workspaceId_externalUserId_idx").on(
      table.workspaceId,
      table.externalUserId,
    ),
    index("ChannelGroupMember_linkedContactId_idx")
      .on(table.linkedContactId)
      .where(sql`${table.linkedContactId} IS NOT NULL`),
  ],
)
