import {
  channelGroupService,
  integrationTelegramPersonalService,
} from "@chatbotx.io/business"

export type TelegramGroupGateTarget = {
  id: string
  workspaceId: string
  inboxId: string
}

type GroupPolicySnapshot = {
  mode: "all" | "allowlist" | "off"
  allowedSourceIds: Set<string>
  expiresAt: number
}

export type TelegramGroupGateDeps = {
  getReceiveMode: (target: TelegramGroupGateTarget) => Promise<string>
  listAllowedGroupSourceIds: (
    target: TelegramGroupGateTarget,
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

export const createTelegramGroupIngressGate = (
  deps?: Partial<TelegramGroupGateDeps>,
) => {
  const ttlMs = deps?.ttlMs ?? DEFAULT_CACHE_TTL_MS
  const now = deps?.now ?? (() => Date.now())
  const getReceiveMode =
    deps?.getReceiveMode ??
    (async (target) => {
      const row = await integrationTelegramPersonalService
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
    target: TelegramGroupGateTarget,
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
        // Fail-open to existing cached snapshot (or "all" if cold) so transient
        // DB hiccups never drop legitimate messages silently; downstream
        // `resolveTelegramPersonalGroupInbound` re-verifies on DB write.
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
      target: TelegramGroupGateTarget,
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
