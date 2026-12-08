import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { client } from "@/lib/orpc/orpc"
import { orpc } from "@/lib/orpc/query"

export const useAIProviderModels = (workspaceId: string | undefined) => {
  const queryClient = useQueryClient()
  const [isRefreshing, setIsRefreshing] = useState(false)

  const queryOptions = orpc.aiAgentsAPI.listAIProviderModelsAPI.queryOptions({
    input: { workspaceId: workspaceId ?? "" },
    enabled: Boolean(workspaceId),
    staleTime: 2 * 60 * 1000,
  })

  const query = useQuery(queryOptions)

  const refresh = async () => {
    if (!workspaceId || isRefreshing) {
      return
    }
    setIsRefreshing(true)
    try {
      const fresh = await client.aiAgentsAPI.listAIProviderModelsAPI({
        workspaceId,
        refresh: true,
      })
      queryClient.setQueryData(queryOptions.queryKey, fresh)
    } finally {
      setIsRefreshing(false)
    }
  }

  return {
    ...query,
    refresh,
    isRefreshing,
  }
}
