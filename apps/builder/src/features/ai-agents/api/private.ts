import { listWorkspaceProviderModels } from "@chatbotx.io/ai/server"
import { withWorkspaceIdSchema } from "@/features/workspaces/schema/resource"
import { workspaceAuthorizedMidddleware } from "@/middlewares/auth"
import { authorizedAPI } from "@/orpc"
import { listAIAgents } from "../queries"
import {
  listAIAgentsRequest,
  listAIAgentsResponse,
  listAIProviderModelsRequest,
  listAIProviderModelsResponse,
} from "../schema/query"

const listAIAgentsAPI = authorizedAPI
  .route({
    method: "GET",
    path: "/workspaces/{workspaceId}/ai-agents",
    summary: "List AI agents",
    tags: ["AI"],
  })
  .input(listAIAgentsRequest.and(withWorkspaceIdSchema))
  .use(workspaceAuthorizedMidddleware, (input) => input.workspaceId)
  .output(listAIAgentsResponse)
  .handler(async ({ input }) => await listAIAgents(input))

const listAIProviderModelsAPI = authorizedAPI
  .route({
    method: "GET",
    path: "/workspaces/{workspaceId}/ai-agents/provider-models",
    summary: "List live AI provider models",
    tags: ["AI"],
  })
  .input(listAIProviderModelsRequest.and(withWorkspaceIdSchema))
  .use(workspaceAuthorizedMidddleware, (input) => input.workspaceId)
  .output(listAIProviderModelsResponse)
  .handler(
    async ({ input }) =>
      await listWorkspaceProviderModels({
        workspaceId: input.workspaceId,
        refresh: input.refresh,
      }),
  )

export const aiAgentsAuthenticatedAPI = {
  listAIAgentsAPI,
  listAIProviderModelsAPI,
}
