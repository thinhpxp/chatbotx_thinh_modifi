import { defineRelationsPart } from "drizzle-orm"
// biome-ignore lint/performance/noNamespaceImport: drizzle schema
import * as schema from "../schema"

export const channelGroupMemberRelations = defineRelationsPart(schema, (r) => ({
  channelGroupMemberModel: {
    workspace: r.one.workspaceModel({
      from: r.channelGroupMemberModel.workspaceId,
      to: r.workspaceModel.id,
      optional: false,
    }),
    group: r.one.channelGroupModel({
      from: r.channelGroupMemberModel.groupId,
      to: r.channelGroupModel.id,
      optional: false,
    }),
    linkedContact: r.one.contactModel({
      from: r.channelGroupMemberModel.linkedContactId,
      to: r.contactModel.id,
    }),
  },
}))
