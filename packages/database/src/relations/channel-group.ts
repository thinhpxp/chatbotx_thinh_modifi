import { defineRelationsPart } from "drizzle-orm"
// biome-ignore lint/performance/noNamespaceImport: drizzle schema
import * as schema from "../schema"

export const channelGroupRelations = defineRelationsPart(schema, (r) => ({
  channelGroupModel: {
    workspace: r.one.workspaceModel({
      from: r.channelGroupModel.workspaceId,
      to: r.workspaceModel.id,
      optional: false,
    }),
    inbox: r.one.inboxModel({
      from: r.channelGroupModel.inboxId,
      to: r.inboxModel.id,
      optional: false,
    }),
    members: r.many.channelGroupMemberModel({
      from: r.channelGroupModel.id,
      to: r.channelGroupMemberModel.groupId,
    }),
    conversations: r.many.conversationModel({
      from: r.channelGroupModel.id,
      to: r.conversationModel.groupId,
    }),
  },
}))
