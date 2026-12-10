import {
  channelGroupService,
  integrationZaloPersonalService,
} from "@chatbotx.io/business"

export type ZaloGroupGateTarget = {
  id: string
  workspaceId: string
  inboxId: string
}

type GroupPolicySnapshot = {
  mode: "all" | "allowlist" | "off"
  allowedSourceIds: Set<string>
  expiresAt: number
}

export type ZaloGroupGateDeps = {
  getReceiveMode: (target: ZaloGroupGateTarget) => Promise<string>
  listAllowedGroupSourceIds: (
    target: ZaloGroupGateTarget,
  ) => Promise<Set<string>>
  ttlMs?: number
  now?: () => number
}

const DEFAULT_CACHE_TTL_MS = 15_000

const normalizeMode = (
  raw: string | null | undefined,
): "all" | "allowlist" | "off" => {
  if (raw === "off") {
    return "off"
  }
  if (raw === "allowlist") {
    return "allowlist"
  }
  return "all"
}

export const createZaloGroupIngressGate = (
  deps?: Partial<ZaloGroupGateDeps>,
) => {
  const ttlMs = deps?.ttlMs ?? DEFAULT_CACHE_TTL_MS
  const now = deps?.now ?? (() => Date.now())
  const getReceiveMode =
    deps?.getReceiveMode ??
    (async (target) => {
      const row = await integrationZaloPersonalService
        .findById({
          id: target.id,
          workspaceId: target.workspaceId,
        })
        .catch(() => null)
      return row?.groupReceiveMode ?? "all"
    })
  const listAllowedGroupSourceIds =
    deps?.listAllowedGroupSourceIds ??
    (async (target) => {
      const groups = await channelGroupService.listGroups({
        workspaceId: target.workspaceId,
        inboxId: target.inboxId,
        limit: 500,
      })
      return new Set(groups.filter((g) => g.isAllowed).map((g) => g.sourceId))
    })

  const cache = new Map<string, GroupPolicySnapshot>()
  const inflight = new Map<string, Promise<GroupPolicySnapshot>>()

  const loadSnapshot = (
    target: ZaloGroupGateTarget,
  ): Promise<GroupPolicySnapshot> => {
    const current = now()
    const cached = cache.get(target.id)
    if (cached && cached.expiresAt > current) {
      return Promise.resolve(cached)
    }
    const existingPromise = inflight.get(target.id)
    if (existingPromise) {
      return existingPromise
    }
    const promise = (async () => {
      try {
        const rawMode = await getReceiveMode(target)
        const mode = normalizeMode(rawMode)
        const allowedSourceIds =
          mode === "allowlist"
            ? await listAllowedGroupSourceIds(target)
            : new Set<string>()
        const snapshot: GroupPolicySnapshot = {
          mode,
          allowedSourceIds,
          expiresAt: now() + ttlMs,
        }
        cache.set(target.id, snapshot)
        return snapshot
      } catch {
        return (
          cached ?? {
            mode: "all",
            allowedSourceIds: new Set<string>(),
            expiresAt: now() + 2000,
          }
        )
      } finally {
        inflight.delete(target.id)
      }
    })()
    inflight.set(target.id, promise)
    return promise
  }

  return {
    async shouldAcceptGroup(
      target: ZaloGroupGateTarget,
      groupSourceId: string,
    ): Promise<boolean> {
      const snapshot = await loadSnapshot(target)
      if (snapshot.mode === "off") {
        return false
      }
      if (snapshot.mode === "allowlist") {
        return snapshot.allowedSourceIds.has(groupSourceId)
      }
      return true
    },
    clearCache(integrationId?: string): void {
      if (integrationId) {
        cache.delete(integrationId)
      } else {
        cache.clear()
      }
    },
  }
}
