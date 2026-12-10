import type { TelegramProxyTestResult } from "@chatbotx.io/integration-telegram-personal/proxy-check"

export type TelegramPersonalProxyTestOutcome =
  | TelegramProxyTestResult
  | { ok: false; reason: "blocked" }

type TelegramProxyTester = (
  proxyUrl: string,
) => Promise<TelegramPersonalProxyTestOutcome>

let tester: TelegramProxyTester | null = null

/**
 * Node-only DNS/socket probe registered from `/api` and `/rpc` route
 * handlers to keep the Edge instrumentation graph free of `node:*` built-ins.
 */
export const registerTelegramProxyTester = (
  next: TelegramProxyTester,
): void => {
  tester = next
}

export const runTelegramProxyTest = (
  proxyUrl: string,
): Promise<TelegramPersonalProxyTestOutcome> => {
  if (!tester) {
    throw new Error("The Telegram proxy tester is not registered")
  }
  return tester(proxyUrl)
}
