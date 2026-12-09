import { describe, expect, it } from "vitest"
import {
  buildMtTransport,
  createMtClient,
  EmbeddedNodeCryptoProvider,
  HttpProxyMtTransport,
  NodeTcpMtTransport,
  SocksProxyMtTransport,
} from "../src/lib/mtcute-runtime"

describe("mtcute phase 0 spike", () => {
  it("initializes embedded wasm crypto and AES-IGE round-trips cleanly", () => {
    const crypto = new EmbeddedNodeCryptoProvider()
    crypto.initialize()

    const key = new Uint8Array(32).fill(7)
    const iv = new Uint8Array(32).fill(3)
    const plain = new Uint8Array(32).fill(42)

    const scheme = crypto.createAesIge(key, iv)
    const encrypted = scheme.encrypt(plain)
    const decrypted = scheme.decrypt(encrypted)

    expect(Buffer.from(encrypted).equals(Buffer.from(plain))).toBe(false)
    expect(Buffer.from(decrypted)).toEqual(Buffer.from(plain))
  })

  it("selects TCP, HTTP, and SOCKS transports without better-sqlite3", () => {
    expect(buildMtTransport()).toBeInstanceOf(NodeTcpMtTransport)
    expect(
      buildMtTransport("http://user:pass@proxy.example.com:8080"),
    ).toBeInstanceOf(HttpProxyMtTransport)
    expect(
      buildMtTransport("socks5://user:pass@proxy.example.com:1080"),
    ).toBeInstanceOf(SocksProxyMtTransport)
  })

  it("constructs TelegramClient with MemoryStorage cleanly", async () => {
    const client = createMtClient({
      apiId: 123_456,
      apiHash: "0123456789abcdef0123456789abcdef",
      disableUpdates: true,
    })
    expect(client).toBeDefined()
    await client.destroy()
  })
})
