import z from "zod"
import { aiAgentResourceSchema, publicAIAgentResourceSchema } from "./resource"

export const listAIAgentsRequest = z.object({
  page: z.coerce.number().int().min(1).default(1),
  perPage: z.coerce.number().int().min(1).default(10),
  sort: z
    .array(z.object({ id: z.string(), desc: z.boolean() }))
    .default([{ id: "createdAt", desc: true }]),
  name: z.string().optional(),
})

export type ListAIAgentsRequest = z.infer<typeof listAIAgentsRequest> & {
  workspaceId: string
}

export const listAIAgentsResponse = z.object({
  data: z.array(aiAgentResourceSchema),
  pageCount: z.number().int(),
})

export const publicListAIAgentsResponse = z.object({
  data: z.array(publicAIAgentResourceSchema),
  pageCount: z.number().int(),
})

export type ListAIAgentsResponse = z.infer<typeof listAIAgentsResponse>

export const aiProviderModelOptionSchema = z.object({
  label: z.string(),
  value: z.string(),
})

export const listAIProviderModelsRequest = z.object({
  refresh: z.coerce.boolean().optional(),
})

export const listAIProviderModelsResponse = z.object({
  providers: z.record(z.string(), z.array(aiProviderModelOptionSchema)),
  openaiCompatible: z.record(z.string(), z.array(aiProviderModelOptionSchema)),
  fetchedProviders: z.array(z.string()),
})

export type ListAIProviderModelsResponse = z.infer<
  typeof listAIProviderModelsResponse
>
