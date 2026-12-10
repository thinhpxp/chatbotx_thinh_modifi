import { describe, expect, it, vi } from "vitest"
import {
  extractFloodWaitSeconds,
  isTelegramPersonalSessionError,
  toTelegramPersonalChannelError,
  toTelegramPersonalLoginError,
} from "../src/lib/error-mapper"
import {
  describeTelegramProxy,
  parseTelegramProxyUrl,
  TelegramProxyUrlError,
} from "../src/lib/proxy"
import {
  buildTelegramGroupSourceId,
  buildTelegramMessageSourceId,
  isTelegramGroupSourceId,
  parseTelegramThreadTarget,
} from "../src/lib/thread-target"

vi.mock("@chatbotx.io/business/net/ssrf-guard", () => ({
  checkSsrfSafety: vi.fn(async () => ({ unsafe: false })),
}))

describe("Telegram proxy URL validation", () => {
  it("parses http, https, socks4, and socks5 proxies without exposing credentials", () => {
    expect(describeTelegramProxy("socks5://user:pass@1.2.3.4:1080")).toEqual({
      host: "1.2.3.4",
      port: 1080,
      protocol: "socks5",
      hasAuth: true,
    })
    expect(describeTelegramProxy("http://proxy.example.com:3128")).toEqual({
      host: "proxy.example.com",
      port: 3128,
      protocol: "http",
      hasAuth: false,
    })
    expect(parseTelegramProxyUrl("https://proxy.example.com").port).toBe("")
  })

  it("rejects non-proxy protocols or URLs with paths/queries", () => {
    expect(() => parseTelegramProxyUrl("ftp://1.2.3.4:21")).toThrow(
      TelegramProxyUrlError,
    )
    expect(() => parseTelegramProxyUrl("http://1.2.3.4:8080/path")).toThrow(
      TelegramProxyUrlError,
    )
  })
})

describe("Telegram error mapping and thread targets", () => {
  it("extracts flood wait durations and detects session errors", () => {
    const floodErr = Object.assign(new Error("FLOOD_WAIT_45"), {
      text: "FLOOD_WAIT_45",
    })
    expect(extractFloodWaitSeconds(floodErr)).toBe(45)
    const mappedFlood = toTelegramPersonalChannelError(floodErr)
    expect(mappedFlood.category).toBe("rate_limited")

    const revoked = Object.assign(new Error("SESSION_REVOKED"), {
      text: "SESSION_REVOKED",
    })
    expect(isTelegramPersonalSessionError(revoked)).toBe(true)
    expect(toTelegramPersonalLoginError(revoked).category).toBe("auth_failed")
  })

  it("distinguishes 1:1 user targets from group/channel targets and scopes message ids", () => {
    const groupSource = buildTelegramGroupSourceId("-100123456789")
    expect(isTelegramGroupSourceId(groupSource)).toBe(true)
    expect(parseTelegramThreadTarget(groupSource)).toEqual({
      threadId: "-100123456789",
      isGroup: true,
    })
    expect(parseTelegramThreadTarget("998877")).toEqual({
      threadId: "998877",
      isGroup: false,
    })
    expect(buildTelegramMessageSourceId(groupSource, "42")).toBe(
      "group:-100123456789:42",
    )
  })
})
