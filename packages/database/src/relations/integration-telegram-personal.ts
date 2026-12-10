import { defineRelationsPart } from "drizzle-orm"
// biome-ignore lint/performance/noNamespaceImport: drizzle schema
import * as schema from "../schema"

export const integrationTelegramPersonalRelations = defineRelationsPart(
  schema,
  (r) => ({
    integrationTelegramPersonalModel: {
      workspace: r.one.workspaceModel({
        from: r.integrationTelegramPersonalModel.workspaceId,
        to: r.workspaceModel.id,
        optional: false,
      }),
      inbox: r.one.inboxModel({
        from: r.integrationTelegramPersonalModel.inboxId,
        to: r.inboxModel.id,
        optional: false,
      }),
    },
  }),
)
