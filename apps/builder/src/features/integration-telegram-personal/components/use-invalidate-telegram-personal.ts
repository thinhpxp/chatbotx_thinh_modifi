"use client"

import { useQueryClient } from "@tanstack/react-query"
import { useCallback } from "react"
import { orpc } from "@/lib/orpc/query"

export function useInvalidateTelegramPersonal() {
  const queryClient = useQueryClient()
  return useCallback(() => {
    queryClient
      .invalidateQueries({
        queryKey: orpc.telegramPersonalAPI.list.key(),
      })
      .catch(() => undefined)
  }, [queryClient])
}
