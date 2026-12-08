import { zodBigintAsString } from "@chatbotx.io/utils"
import { z } from "zod"
import { workspaceAuthorizedMidddleware } from "@/middlewares/auth"
import { authorizedAPI } from "@/orpc"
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

const workspaceRequest = z.object({ workspaceId: zodBigintAsString() })

export const channelGroupsAPI = {
  list: authorizedAPI
    .route({
      method: "GET",
      path: "/workspaces/{workspaceId}/channel-groups",
      summary: "List channel groups",
      tags: ["Channel groups"],
    })
    .input(workspaceRequest.merge(listChannelGroupsPublicRequest))
    .use(workspaceAuthorizedMidddleware, (input) => input.workspaceId)
    .output(z.object({ data: z.array(channelGroupWithConversationResource) }))
    .handler(async ({ input }) => ({
      data: await listWorkspaceChannelGroups({
        workspaceId: input.workspaceId,
        inboxId: input.inboxId,
        search: input.search,
        cursor: input.cursor,
        limit: input.limit,
      }),
    })),

  get: authorizedAPI
    .route({
      method: "GET",
      path: "/workspaces/{workspaceId}/channel-groups/{id}",
      summary: "Get channel group",
      tags: ["Channel groups"],
    })
    .input(workspaceRequest.merge(channelGroupIdParam))
    .use(workspaceAuthorizedMidddleware, (input) => input.workspaceId)
    .output(channelGroupResource)
    .handler(({ input }) =>
      getWorkspaceChannelGroup({
        workspaceId: input.workspaceId,
        id: input.id,
      }),
    ),

  update: authorizedAPI
    .route({
      method: "PATCH",
      path: "/workspaces/{workspaceId}/channel-groups/{id}",
      summary: "Update channel group settings",
      tags: ["Channel groups"],
    })
    .input(workspaceRequest.merge(updateChannelGroupPublicRequest))
    .use(workspaceAuthorizedMidddleware, (input) => input.workspaceId)
    .output(channelGroupResource)
    .handler(({ input }) =>
      updateWorkspaceChannelGroup({
        workspaceId: input.workspaceId,
        id: input.id,
        isAllowed: input.isAllowed,
        aiTriggerMode: input.aiTriggerMode,
        aiTriggerPrefixes: input.aiTriggerPrefixes,
      }),
    ),

  listMembers: authorizedAPI
    .route({
      method: "GET",
      path: "/workspaces/{workspaceId}/channel-groups/{id}/members",
      summary: "List channel group members",
      tags: ["Channel groups"],
    })
    .input(workspaceRequest.merge(listChannelGroupMembersPublicRequest))
    .use(workspaceAuthorizedMidddleware, (input) => input.workspaceId)
    .output(
      z.object({
        members: z.array(channelGroupMemberResource),
        total: z.number().int(),
      }),
    )
    .handler(({ input }) =>
      listWorkspaceChannelGroupMembers({
        workspaceId: input.workspaceId,
        groupId: input.id,
        search: input.search,
        includeLeft: input.includeLeft,
        limit: input.limit,
        offset: input.offset,
      }),
    ),

  syncMembers: authorizedAPI
    .route({
      method: "POST",
      path: "/workspaces/{workspaceId}/channel-groups/{id}/sync-members",
      summary: "Sync channel group members",
      tags: ["Channel groups"],
    })
    .input(workspaceRequest.merge(channelGroupIdParam))
    .use(workspaceAuthorizedMidddleware, (input) => input.workspaceId)
    .output(syncChannelGroupMembersResponse)
    .handler(({ input }) =>
      syncWorkspaceChannelGroupMembers({
        workspaceId: input.workspaceId,
        groupId: input.id,
      }),
    ),

  promoteMember: authorizedAPI
    .route({
      method: "POST",
      path: "/workspaces/{workspaceId}/channel-groups/{id}/members/{memberId}/promote",
      summary: "Promote group member to CRM contact",
      tags: ["Channel groups"],
    })
    .input(workspaceRequest.merge(promoteChannelGroupMemberPublicRequest))
    .use(workspaceAuthorizedMidddleware, (input) => input.workspaceId)
    .output(promoteChannelGroupMemberResponse)
    .handler(({ input }) =>
      promoteWorkspaceChannelGroupMember({
        workspaceId: input.workspaceId,
        groupId: input.id,
        memberId: input.memberId,
      }),
    ),
}
