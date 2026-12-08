import { z } from "zod"
import {
  possibleErrorsOnFindingResource,
  possibleErrorsOnListingResource,
  possibleErrorsOnMutatingResource,
  possibleErrorsOnZaloPersonalRequest,
} from "@/lib/orpc/orpc-error-helper"
import { workspaceTokenAuthAPIForScope } from "@/orpc"
import {
  getWorkspaceChannelGroup,
  listWorkspaceChannelGroupMembers,
  listWorkspaceChannelGroups,
  promoteWorkspaceChannelGroupMember,
  syncWorkspaceChannelGroupMembers,
  updateWorkspaceChannelGroup,
} from "../lib/manage-channel-groups"
import {
  channelGroupIdParam,
  listChannelGroupMembersPublicRequest,
  listChannelGroupsPublicRequest,
  promoteChannelGroupMemberPublicRequest,
  updateChannelGroupPublicRequest,
} from "../schema/request"
import {
  channelGroupMemberResource,
  channelGroupResource,
  channelGroupWithConversationResource,
  promoteChannelGroupMemberResponse,
  syncChannelGroupMembersResponse,
} from "../schema/resource"

const workspaceTokenAuthAPI = workspaceTokenAuthAPIForScope("inbox")

export const channelGroupsPublicRouter = {
  list: workspaceTokenAuthAPI
    .route({
      method: "GET",
      path: "/v1/channel-groups",
      summary: "List channel groups",
      description:
        "Lists known group chats synced from workspace channels (such as Zalo personal groups) together with their linked inbox conversation id.",
      tags: ["Conversations"],
    })
    .input(listChannelGroupsPublicRequest)
    .output(z.object({ data: z.array(channelGroupWithConversationResource) }))
    .errors(possibleErrorsOnListingResource)
    .handler(async ({ context, input }) => ({
      data: await listWorkspaceChannelGroups({
        workspaceId: context.workspace.id,
        inboxId: input.inboxId,
        search: input.search,
        cursor: input.cursor,
        limit: input.limit,
      }),
    })),

  get: workspaceTokenAuthAPI
    .route({
      method: "GET",
      path: "/v1/channel-groups/{id}",
      summary: "Get channel group",
      description:
        "Returns a single channel group and its automation settings.",
      tags: ["Conversations"],
    })
    .input(channelGroupIdParam)
    .output(channelGroupResource)
    .errors(possibleErrorsOnFindingResource)
    .handler(({ context, input }) =>
      getWorkspaceChannelGroup({
        workspaceId: context.workspace.id,
        id: input.id,
      }),
    ),

  update: workspaceTokenAuthAPI
    .route({
      method: "PATCH",
      path: "/v1/channel-groups/{id}",
      summary: "Update channel group settings",
      description:
        "Updates allowlist status and AI/automation trigger settings (`aiTriggerMode`, `aiTriggerPrefixes`) for a group chat.",
      tags: ["Conversations"],
    })
    .input(updateChannelGroupPublicRequest)
    .output(channelGroupResource)
    .errors(possibleErrorsOnMutatingResource)
    .handler(({ context, input }) =>
      updateWorkspaceChannelGroup({
        workspaceId: context.workspace.id,
        id: input.id,
        isAllowed: input.isAllowed,
        aiTriggerMode: input.aiTriggerMode,
        aiTriggerPrefixes: input.aiTriggerPrefixes,
      }),
    ),

  listMembers: workspaceTokenAuthAPI
    .route({
      method: "GET",
      path: "/v1/channel-groups/{id}/members",
      summary: "List channel group members",
      description:
        "Lists known participants of a group chat, their group role (owner/admin/member), and any linked 1:1 CRM contact id.",
      tags: ["Conversations"],
    })
    .input(listChannelGroupMembersPublicRequest)
    .output(
      z.object({
        members: z.array(channelGroupMemberResource),
        total: z.number().int(),
      }),
    )
    .errors(possibleErrorsOnFindingResource)
    .handler(({ context, input }) =>
      listWorkspaceChannelGroupMembers({
        workspaceId: context.workspace.id,
        groupId: input.id,
        search: input.search,
        includeLeft: input.includeLeft,
        limit: input.limit,
        offset: input.offset,
      }),
    ),

  syncMembers: workspaceTokenAuthAPI
    .route({
      method: "POST",
      path: "/v1/channel-groups/{id}/sync-members",
      summary: "Sync channel group members from channel",
      description:
        "Fetches the latest group metadata and member profiles from the connected channel (Zalo personal) and updates the local member directory.",
      tags: ["Conversations"],
    })
    .input(channelGroupIdParam)
    .output(syncChannelGroupMembersResponse)
    .errors(possibleErrorsOnZaloPersonalRequest)
    .handler(({ context, input }) =>
      syncWorkspaceChannelGroupMembers({
        workspaceId: context.workspace.id,
        groupId: input.id,
      }),
    ),

  promoteMember: workspaceTokenAuthAPI
    .route({
      method: "POST",
      path: "/v1/channel-groups/{id}/members/{memberId}/promote",
      summary: "Promote group member to CRM contact",
      description:
        "Creates (or links an existing) 1:1 CRM Contact for a group participant so agents can message them directly or manage them in CRM.",
      tags: ["Conversations"],
    })
    .input(promoteChannelGroupMemberPublicRequest)
    .output(promoteChannelGroupMemberResponse)
    .errors(possibleErrorsOnMutatingResource)
    .handler(({ context, input }) =>
      promoteWorkspaceChannelGroupMember({
        workspaceId: context.workspace.id,
        groupId: input.id,
        memberId: input.memberId,
      }),
    ),
}
