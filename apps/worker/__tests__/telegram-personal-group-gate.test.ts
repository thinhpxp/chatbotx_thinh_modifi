import { describe, expect, it, vi } from "vitest"
import { createTelegramGroupIngressGate } from "../src/telegram-personal/group-gate"

const TARGET = {
  id: "int-1",
  workspaceId: "ws-1",
  inboxId: "inbox-1",
}

describe("telegram-personal early group ingress gate", () => {
  it("accepts only allowlisted groups in allowlist mode and caches within TTL", async () => {
    let clock = 1000
    const getReceiveMode = vi.fn().mockResolvedValue("allowlist")
    const listAllowedGroupSourceIds = vi
      .fn()
      .mockResolvedValue(new Set(["-1002199478636"]))

    const gate = createTelegramGroupIngressGate({
      getReceiveMode,
      listAllowedGroupSourceIds,
      ttlMs: 15_000,
      now: () => clock,
    })

    const [allowed, blockedA, blockedB] = await Promise.all([
      gate.shouldAcceptGroup(TARGET, "-1002199478636"),
      gate.shouldAcceptGroup(TARGET, "-1001236644871"),
      gate.shouldAcceptGroup(TARGET, "-1009999999999"),
    ])

    expect(allowed).toBe(true)
    expect(blockedA).toBe(false)
    expect(blockedB).toBe(false)
    expect(getReceiveMode).toHaveBeenCalledTimes(1)
    expect(listAllowedGroupSourceIds).toHaveBeenCalledTimes(1)

    // Advance past TTL and switch mode to "off".
    clock += 20_000
    getReceiveMode.mockResolvedValue("off")
    expect(await gate.shouldAcceptGroup(TARGET, "-1002199478636")).toBe(false)
    expect(getReceiveMode).toHaveBeenCalledTimes(2)
  })
})
