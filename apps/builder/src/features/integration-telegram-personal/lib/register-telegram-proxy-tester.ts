import "@chatbotx.io/integration-telegram-personal/register"
import { isSsrfUnsafeUrl } from "@chatbotx.io/business/net/ssrf-guard"
import { testTelegramProxy } from "@chatbotx.io/integration-telegram-personal/proxy-check"
import { registerTelegramProxyTester } from "./telegram-proxy-tester"

registerTelegramProxyTester(async (proxyUrl) => {
  let unsafe: boolean
  try {
    unsafe = await isSsrfUnsafeUrl(proxyUrl)
  } catch {
    unsafe = true
  }
  if (unsafe) {
    return { ok: false, reason: "blocked" }
  }
  return await testTelegramProxy(proxyUrl)
})
