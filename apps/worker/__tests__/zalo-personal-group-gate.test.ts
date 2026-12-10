import { describe, expect, it, vi } from "vitest"
import { createZaloGroupIngressGate } from "../src/zalo-personal/group-gate"

const TARGET = {
  id: "zalo-int-1",
  workspaceId: "ws-1",
  inboxId: "inbox-zalo-1",
}

describe("zalo-personal early group ingress gate", () => {
  it("filters disallowed groups before queue in allowlist and off modes", async () => {
    let clock = 1000
    const getReceiveMode = vi.fn().mockResolvedValue("allowlist")
    const listAllowedGroupSourceIds = vi
      .fn()
      .mockResolvedValue(new Set(["6254631071041295297"]))

    const gate = createZaloGroupIngressGate({
      getReceiveMode,
      listAllowedGroupSourceIds,
      ttlMs: 15_000,
      now: () => clock,
    })

    const [allowed, disallowed] = await Promise.all([
      gate.shouldAcceptGroup(TARGET, "6254631071041295297"),
      gate.shouldAcceptGroup(TARGET, "8550499498505721508"),
    ])

    expect(allowed).toBe(true)
    expect(disallowed).toBe(false)
    expect(getReceiveMode).toHaveBeenCalledTimes(1)
    expect(listAllowedGroupSourceIds).toHaveBeenCalledTimes(1)

    clock += 20_000
    getReceiveMode.mockResolvedValue("off")
    expect(await gate.shouldAcceptGroup(TARGET, "6254631071041295297")).toBe(
      false,
    )
    expect(getReceiveMode).toHaveBeenCalledTimes(2)
  })
})
