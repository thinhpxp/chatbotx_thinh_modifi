import {
  channelGroupMemberRoles,
  groupAiTriggerModes,
} from "@chatbotx.io/database/partials"
import { z } from "zod"

export const channelGroupSummaryResource = z.object({
  id: z.string().describe("Channel group id."),
  sourceId: z.string().describe("Platform group id (e.g. Zalo group id)."),
  name: z.string().describe("Group display name."),
  avatar: z.string().nullable().describe("Group avatar URL, if available."),
  memberCount: z.number().int().describe("Known member count of the group."),
  aiTriggerMode: groupAiTriggerModes.describe(
    "When AI/keyword automation replies in this group: `mention_or_prefix`, `all`, or `off`.",
  ),
  aiTriggerPrefixes: z
    .array(z.string())
    .nullable()
    .describe(
      "Group-specific command prefixes (null falls back to the channel's defaults).",
    ),
  isAllowed: z
    .boolean()
    .describe("Whether incoming messages from this group are accepted."),
})
export type ChannelGroupSummaryResource = z.infer<
  typeof channelGroupSummaryResource
>

export const channelGroupResource = channelGroupSummaryResource.extend({
  inboxId: z.string().describe("Inbox that owns this group."),
  channel: z.string().describe("Channel type (e.g. `zaloPersonal`)."),
  lastSyncedAt: z.coerce
    .date()
    .nullable()
    .describe("When the group's metadata and member list were last synced."),
  metadata: z.record(z.string(), z.unknown()).nullable(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
})
export type ChannelGroupResource = z.infer<typeof channelGroupResource>

export const channelGroupWithConversationResource = channelGroupResource.extend(
  {
    conversationId: z
      .string()
      .nullable()
      .describe(
        "Associated group conversation id in the workspace inbox, if created.",
      ),
  },
)
export type ChannelGroupWithConversationResource = z.infer<
  typeof channelGroupWithConversationResource
>

export const channelGroupMemberResource = z.object({
  id: z.string().describe("Group member id."),
  groupId: z.string(),
  externalUserId: z
    .string()
    .describe("Platform user id of the participant (e.g. Zalo uid)."),
  displayName: z.string().describe("Member display name in the group."),
  zaloName: z.string().nullable().describe("Zalo account name, if known."),
  avatar: z.string().nullable().describe("Member avatar URL, if known."),
  role: channelGroupMemberRoles.describe(
    "Role in the group: owner/admin/member.",
  ),
  linkedContactId: z
    .string()
    .nullable()
    .describe(
      "Linked 1:1 CRM contact id in this inbox, or null if not yet linked.",
    ),
  lastSeenAt: z.coerce.date().nullable(),
  leftAt: z.coerce
    .date()
    .nullable()
    .describe("Timestamp when the member left or was removed, if applicable."),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
})
export type ChannelGroupMemberResource = z.infer<
  typeof channelGroupMemberResource
>

export const syncChannelGroupMembersResponse = z.object({
  group: channelGroupResource,
  syncedMembers: z.number().int().nonnegative(),
})

export const promoteChannelGroupMemberResponse = z.object({
  contactId: z.string().describe("CRM contact id in this workspace."),
  memberId: z.string(),
  isNew: z
    .boolean()
    .describe("True when a new CRM contact was created for this member."),
})
