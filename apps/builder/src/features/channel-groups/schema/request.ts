import { groupAiTriggerModes } from "@chatbotx.io/database/partials"
import { zodBigintAsString } from "@chatbotx.io/utils"
import { z } from "zod"

export const channelGroupIdParam = z.object({
  id: zodBigintAsString().describe(
    "Channel group id from `channelGroups.list`.",
  ),
})

export const listChannelGroupsPublicRequest = z.object({
  inboxId: zodBigintAsString()
    .optional()
    .describe("Filter groups belonging to one channel inbox."),
  search: z
    .string()
    .trim()
    .max(200)
    .optional()
    .describe("Case-insensitive substring match against group name."),
  cursor: zodBigintAsString()
    .optional()
    .describe("Return groups with id strictly smaller than this cursor."),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(100)
    .default(50)
    .optional()
    .describe("Maximum number of groups to return (1-100, default 50)."),
})

export const updateChannelGroupPublicRequest = channelGroupIdParam.extend({
  isAllowed: z
    .boolean()
    .optional()
    .describe(
      "Allow or block incoming messages when the inbox is in allowlist mode.",
    ),
  aiTriggerMode: groupAiTriggerModes
    .optional()
    .describe(
      "Override when AI/keyword automation replies in this group (`mention_or_prefix`, `all`, `off`).",
    ),
  aiTriggerPrefixes: z
    .array(z.string().trim().min(1).max(32))
    .max(20)
    .nullable()
    .optional()
    .describe(
      "Custom command prefixes for this group, or `null` to inherit the channel defaults.",
    ),
})

export const listChannelGroupMembersPublicRequest = channelGroupIdParam.extend({
  search: z
    .string()
    .trim()
    .max(200)
    .optional()
    .describe("Filter members by display name or Zalo name."),
  includeLeft: z.coerce
    .boolean()
    .optional()
    .describe("When true, include members who have left the group."),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(200)
    .default(50)
    .optional()
    .describe("Maximum number of members to return (1-200, default 50)."),
  offset: z.coerce
    .number()
    .int()
    .min(0)
    .default(0)
    .optional()
    .describe("Number of members to skip for pagination (default 0)."),
})

export const promoteChannelGroupMemberPublicRequest =
  channelGroupIdParam.extend({
    memberId: zodBigintAsString().describe(
      "Member id from `channelGroups.listMembers`.",
    ),
  })
