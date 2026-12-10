import type {
  TelegramPersonalListenerError,
  TelegramPersonalListenTarget,
} from "@chatbotx.io/business"
import type {
  TelegramPersonalGroupEventPayload,
  TelegramPersonalMessagePayload,
} from "@chatbotx.io/integration-telegram-personal"
import type {
  TelegramListenerEndReason,
  TelegramListenerHandle,
  TelegramListenerHandlers,
} from "@chatbotx.io/integration-telegram-personal/runtime"

export const LEASE_TTL_SECONDS = 60
export const RESTART_BACKOFF_MS = [5000, 30_000, 120_000, 300_000] as const
export const PROXY_CHECK_AFTER_FAILURES = 3

export type TelegramSupervisorDeps = {
  owner: string
  capacity: number
  listTargets: () => Promise<TelegramPersonalListenTarget[]>
  lease: {
    claim: (key: string, owner: string, ttlSeconds: number) => Promise<boolean>
    renew: (key: string, owner: string, ttlSeconds: number) => Promise<boolean>
    release: (key: string, owner: string) => Promise<boolean>
    ownerOf: (key: string) => Promise<string | null>
  }
  startListener: (
    auth: TelegramPersonalListenTarget["auth"],
    handlers: TelegramListenerHandlers,
  ) => Promise<TelegramListenerHandle>
  isSessionError: (error: unknown) => boolean
  checkProxy?: (
    auth: TelegramPersonalListenTarget["auth"],
  ) => Promise<{ ok: boolean } | null>
  enqueueMessage: (
    target: TelegramPersonalListenTarget,
    payload: TelegramPersonalMessagePayload,
  ) => Promise<void>
  enqueueEditMessage?: (
    target: TelegramPersonalListenTarget,
    payload: TelegramPersonalMessagePayload,
  ) => Promise<void>
  enqueueGroupEvent?: (
    target: TelegramPersonalListenTarget,
    event: TelegramPersonalGroupEventPayload,
  ) => Promise<void>
  history?: {
    listRuns: (
      integrationIds: string[],
    ) => Promise<{ id: string; integrationId: string }[]>
    sync: (input: {
      runId: string
      target: TelegramPersonalListenTarget
      handle: TelegramListenerHandle
      isHeld: () => boolean
    }) => Promise<void>
  }
  markListening: (target: TelegramPersonalListenTarget) => Promise<void>
  markStopped: (
    target: TelegramPersonalListenTarget,
    error: TelegramPersonalListenerError,
  ) => Promise<void>
  log: {
    info: (data: Record<string, unknown>, message: string) => void
    warn: (data: Record<string, unknown>, message: string) => void
    error: (data: Record<string, unknown>, message: string) => void
  }
  now?: () => number
}

type Held = {
  target: TelegramPersonalListenTarget
  fingerprint: string
  handle: TelegramListenerHandle | null
  generation: number
  connected: boolean
}

export const telegramListenerLeaseKey = (integrationId: string): string =>
  `telegram-personal:listener:${integrationId}`

type StoredBlob = { iv?: unknown; tag?: unknown } | undefined

const blobFingerprint = (blob: StoredBlob): string =>
  blob ? `${String(blob.iv ?? "")}:${String(blob.tag ?? "")}` : "none"

const authFingerprint = (
  auth: TelegramPersonalListenTarget["auth"],
): string => {
  const { session, proxy } = auth as {
    session?: StoredBlob
    proxy?: StoredBlob
  }
  return `${blobFingerprint(session)}|${blobFingerprint(proxy)}`
}

export class TelegramPersonalListenerSupervisor {
  private readonly held = new Map<string, Held>()
  private readonly failures = new Map<
    string,
    { count: number; retryAt: number }
  >()
  private generation = 0
  private sweeping: Promise<void> | null = null
  private stopped = false
  private readonly syncingHistory = new Set<string>()
  private readonly deps: TelegramSupervisorDeps

  constructor(deps: TelegramSupervisorDeps) {
    this.deps = deps
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  heldIds(): string[] {
    return [...this.held.keys()]
  }

  sweep(): Promise<void> {
    if (this.stopped) {
      return Promise.resolve()
    }
    this.sweeping ??= this.runSweep().finally(() => {
      this.sweeping = null
    })
    return this.sweeping
  }

  private async runSweep(): Promise<void> {
    let targets: TelegramPersonalListenTarget[]
    try {
      targets = await this.deps.listTargets()
    } catch (error) {
      this.deps.log.error(
        { err: error },
        "Listing Telegram personal accounts failed",
      )
      return
    }
    const byId = new Map(targets.map((target) => [target.id, target]))

    for (const [id, held] of this.held) {
      const target = byId.get(id)
      if (!target) {
        await this.drop(id, "account no longer active")
        continue
      }
      if (authFingerprint(target.auth) !== held.fingerprint) {
        await this.drop(id, "session or proxy changed")
        this.failures.delete(id)
        continue
      }
      const renewed = await this.safely(() =>
        this.deps.lease.renew(
          telegramListenerLeaseKey(id),
          this.deps.owner,
          LEASE_TTL_SECONDS,
        ),
      )
      if (!renewed) {
        await this.drop(id, "lease lost", { releaseLease: false })
      }
    }

    for (const target of targets) {
      if (this.stopped || this.held.size >= this.deps.capacity) {
        break
      }
      if (this.held.has(target.id)) {
        continue
      }
      const failure = this.failures.get(target.id)
      if (failure && failure.retryAt > this.now()) {
        continue
      }
      const claimed = await this.safely(() =>
        this.deps.lease.claim(
          telegramListenerLeaseKey(target.id),
          this.deps.owner,
          LEASE_TTL_SECONDS,
        ),
      )
      if (claimed) {
        this.start(target)
      }
    }

    await this.driveHistory()
  }

  private async driveHistory(): Promise<void> {
    const history = this.deps.history
    if (!history || this.stopped) {
      return
    }
    const ready = [...this.held.values()].filter(
      (held) =>
        held.handle &&
        held.connected &&
        !this.syncingHistory.has(held.target.id),
    )
    if (ready.length === 0) {
      return
    }
    let runs: { id: string; integrationId: string }[]
    try {
      runs = await history.listRuns(ready.map((held) => held.target.id))
    } catch (error) {
      this.deps.log.warn(
        { err: error },
        "Listing Telegram personal history runs failed",
      )
      return
    }
    for (const held of ready) {
      const run = runs.find((item) => item.integrationId === held.target.id)
      if (run && held.handle) {
        this.syncHistory(held, run.id, held.handle)
      }
    }
  }

  private syncHistory(
    held: Held,
    runId: string,
    handle: TelegramListenerHandle,
  ): void {
    const { target, generation } = held
    this.syncingHistory.add(target.id)
    this.deps.history
      ?.sync({
        runId,
        target,
        handle,
        isHeld: () =>
          !this.stopped && this.held.get(target.id)?.generation === generation,
      })
      .catch((error: unknown) => {
        this.deps.log.error(
          { err: error, integrationId: target.id, runId },
          "Telegram personal history sync failed",
        )
      })
      .finally(() => {
        this.syncingHistory.delete(target.id)
      })
  }

  private async safely(call: () => Promise<boolean>): Promise<boolean> {
    try {
      return await call()
    } catch (error) {
      this.deps.log.warn({ err: error }, "Telegram personal lease call failed")
      return false
    }
  }

  private start(target: TelegramPersonalListenTarget): void {
    this.generation += 1
    const generation = this.generation
    const held: Held = {
      target,
      fingerprint: authFingerprint(target.auth),
      handle: null,
      generation,
      connected: false,
    }
    this.held.set(target.id, held)
    const isCurrent = () => this.held.get(target.id)?.generation === generation

    this.deps
      .startListener(target.auth, {
        onMessage: (payload) => {
          this.deps.enqueueMessage(target, payload).catch((error: unknown) => {
            this.deps.log.error(
              { err: error, integrationId: target.id, msgId: payload.msgId },
              "Queueing a Telegram personal message failed",
            )
          })
        },
        onEditMessage: (payload) => {
          this.deps
            .enqueueEditMessage?.(target, payload)
            .catch((error: unknown) => {
              this.deps.log.error(
                { err: error, integrationId: target.id, msgId: payload.msgId },
                "Queueing a Telegram personal message edit failed",
              )
            })
        },
        onGroupEvent: (event) => {
          this.deps
            .enqueueGroupEvent?.(target, event)
            .catch((error: unknown) => {
              this.deps.log.error(
                {
                  err: error,
                  integrationId: target.id,
                  groupId: event.groupId,
                  eventType: event.eventType,
                },
                "Queueing a Telegram personal group event failed",
              )
            })
        },
        onConnected: () => {
          if (!isCurrent()) {
            return
          }
          held.connected = true
          this.failures.delete(target.id)
          this.deps.markListening(target).catch((error: unknown) => {
            this.deps.log.warn(
              { err: error, integrationId: target.id },
              "Recording a Telegram personal connection failed",
            )
          })
        },
        onEnd: (reason, detail) => {
          if (isCurrent()) {
            this.onEnd(target, reason, detail).catch((error: unknown) => {
              this.deps.log.error(
                { err: error, integrationId: target.id },
                "Handling a closed Telegram personal client failed",
              )
            })
          }
        },
      })
      .then((handle) => {
        if (isCurrent() && !this.stopped) {
          held.handle = handle
          this.deps.log.info(
            { integrationId: target.id, workspaceId: target.workspaceId },
            "Telegram personal listener started",
          )
          return
        }
        handle.stop()
      })
      .catch(async (error: unknown) => {
        if (!isCurrent()) {
          return
        }
        await this.drop(target.id, "start failed")
        if (this.deps.isSessionError(error)) {
          await this.markStoppedSafely(target, "session_expired")
          return
        }
        this.deps.log.warn(
          { err: error, integrationId: target.id },
          "Telegram personal listener could not start; retrying later",
        )
        await this.afterFailure(target)
      })
  }

  private async onEnd(
    target: TelegramPersonalListenTarget,
    reason: TelegramListenerEndReason,
    detail?: { retryAfterSeconds?: number; message?: string },
  ): Promise<void> {
    if (reason === "revoked") {
      await this.drop(target.id, "session revoked")
      await this.markStoppedSafely(target, "session_expired")
      return
    }
    if (reason === "flood_wait") {
      const waitSeconds = detail?.retryAfterSeconds ?? 120
      await this.drop(target.id, `flood wait (${waitSeconds}s)`)
      const currentCount = this.failures.get(target.id)?.count ?? 0
      this.failures.set(target.id, {
        count: currentCount + 1,
        retryAt: this.now() + waitSeconds * 1000,
      })
      return
    }
    await this.drop(target.id, "connection closed")
    await this.afterFailure(target)
  }

  private async markStoppedSafely(
    target: TelegramPersonalListenTarget,
    error: TelegramPersonalListenerError,
  ): Promise<void> {
    try {
      await this.deps.markStopped(target, error)
    } catch (markError) {
      this.deps.log.error(
        { err: markError, integrationId: target.id },
        "Marking a Telegram personal account for reconnection failed",
      )
      this.backOff(target.id)
    }
  }

  private async afterFailure(
    target: TelegramPersonalListenTarget,
  ): Promise<void> {
    const count = this.backOff(target.id)
    if (count % PROXY_CHECK_AFTER_FAILURES !== 0 || !this.deps.checkProxy) {
      return
    }
    let result: { ok: boolean } | null
    try {
      result = await this.deps.checkProxy(target.auth)
    } catch (error) {
      this.deps.log.warn(
        { err: error, integrationId: target.id },
        "Testing a Telegram personal proxy failed",
      )
      return
    }
    if (result && !result.ok) {
      this.deps.log.warn(
        { integrationId: target.id, workspaceId: target.workspaceId },
        "Telegram personal proxy is not working; pausing account",
      )
      await this.markStoppedSafely(target, "proxy_unreachable")
    }
  }

  private backOff(id: string): number {
    const count = (this.failures.get(id)?.count ?? 0) + 1
    const pause =
      RESTART_BACKOFF_MS[Math.min(count, RESTART_BACKOFF_MS.length) - 1]
    this.failures.set(id, { count, retryAt: this.now() + pause })
    return count
  }

  private async drop(
    id: string,
    why: string,
    options: { releaseLease?: boolean } = {},
  ): Promise<void> {
    const held = this.held.get(id)
    if (!held) {
      return
    }
    this.held.delete(id)
    held.handle?.stop()
    if (options.releaseLease ?? true) {
      await this.safely(() =>
        this.deps.lease.release(telegramListenerLeaseKey(id), this.deps.owner),
      )
    }
    this.deps.log.info(
      { integrationId: id, why },
      "Telegram personal listener stopped",
    )
  }

  async stop(): Promise<void> {
    this.stopped = true
    await this.sweeping?.catch(() => undefined)
    await Promise.all(
      [...this.held.keys()].map((id) => this.drop(id, "shutdown")),
    )
  }
}
