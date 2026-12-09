import {
  createCipheriv,
  createHash,
  createHmac,
  pbkdf2 as nodePbkdf2,
  randomFillSync,
} from "node:crypto"
import os from "node:os"
import { deflateSync, gunzipSync, inflateSync } from "node:zlib"
import {
  type HttpProxySettings,
  performHttpProxyHandshake,
  performSocksHandshake,
  type SocksProxySettings,
} from "@fuman/net"
import { connectTcp, connectTls } from "@fuman/node"
import {
  type ICorePlatform,
  IntermediatePacketCodec,
  MemoryStorage,
  performHandshakeWithAbort,
  type TelegramTransport,
} from "@mtcute/core"
import { BaseTelegramClient, TelegramClient } from "@mtcute/core/client.js"
import {
  BaseCryptoProvider,
  type BasicDcOption,
  type ICryptoProvider,
  type IEncryptionScheme,
} from "@mtcute/core/utils.js"
import {
  ige256Decrypt,
  ige256Encrypt,
  initSync,
  SIMD_AVAILABLE,
} from "@mtcute/wasm"
import { logger } from "./logger"
import { MTCUTE_SIMD_WASM_BASE64, MTCUTE_WASM_BASE64 } from "./mtcute-wasm"

let wasmInitialized = false

const ensureMtcuteWasm = (): void => {
  if (wasmInitialized) {
    return
  }
  const bytes = Buffer.from(
    SIMD_AVAILABLE ? MTCUTE_SIMD_WASM_BASE64 : MTCUTE_WASM_BASE64,
    "base64",
  )
  initSync(bytes)
  wasmInitialized = true
}

/**
 * Pure-JS/WASM Node crypto provider for `@mtcute/core` without `require.resolve`
 * filesystem lookups, so single-file `tsdown` worker bundles work in Docker.
 */
export class EmbeddedNodeCryptoProvider
  extends BaseCryptoProvider
  implements ICryptoProvider
{
  initialize(): void {
    ensureMtcuteWasm()
  }

  createAesCtr(key: Uint8Array, iv: Uint8Array) {
    const cipher = createCipheriv(`aes-${key.length * 8}-ctr`, key, iv)
    return {
      process: (data: Uint8Array): Uint8Array => cipher.update(data),
    }
  }

  pbkdf2(
    password: Uint8Array,
    salt: Uint8Array,
    iterations: number,
    keylen = 64,
    algo = "sha512",
  ): Promise<Uint8Array> {
    return new Promise((resolve, reject) => {
      nodePbkdf2(password, salt, iterations, keylen, algo, (err, buf) => {
        if (err !== null) {
          reject(err)
          return
        }
        resolve(buf)
      })
    })
  }

  sha1(data: Uint8Array): Uint8Array {
    return createHash("sha1").update(data).digest()
  }

  sha256(data: Uint8Array): Uint8Array {
    return createHash("sha256").update(data).digest()
  }

  hmacSha256(data: Uint8Array, key: Uint8Array): Uint8Array {
    return createHmac("sha256", key).update(data).digest()
  }

  gzip(data: Uint8Array, maxSize: number): Uint8Array | null {
    try {
      return deflateSync(data, { maxOutputLength: maxSize })
    } catch (error) {
      if ((error as { code?: string }).code === "ERR_BUFFER_TOO_LARGE") {
        return null
      }
      throw error
    }
  }

  gunzip(data: Uint8Array): Uint8Array {
    return gunzipSync(data)
  }

  inflate(data: Uint8Array, maxSize: number): Uint8Array {
    return inflateSync(data, { maxOutputLength: maxSize })
  }

  randomFill(buf: Uint8Array): void {
    randomFillSync(buf)
  }

  createAesIge(key: Uint8Array, iv: Uint8Array): IEncryptionScheme {
    ensureMtcuteWasm()
    return {
      encrypt: (data: Uint8Array) => ige256Encrypt(data, key, iv),
      decrypt: (data: Uint8Array) => ige256Decrypt(data, key, iv),
    }
  }
}

export class PinoNodePlatform implements ICorePlatform {
  beforeExit(fn: () => void): () => void {
    process.on("beforeExit", fn)
    return () => {
      process.off("beforeExit", fn)
    }
  }

  log(
    _color: number,
    level: number,
    tag: string,
    fmt: string,
    args: unknown[],
  ): void {
    // Only surface warnings/errors from MTProto transport into Pino.
    if (level <= 2) {
      logger.warn({ mtcuteTag: tag, args }, fmt)
    }
  }

  getDefaultLogLevel(): number | null {
    return 2
  }

  getDeviceModel(): string {
    return `ChatbotX (${os.type()} ${os.arch()})`
  }
}

export class NodeTcpMtTransport implements TelegramTransport {
  async connect(dc: BasicDcOption, abortSignal: AbortSignal) {
    const conn = await connectTcp(
      { address: dc.ipAddress, port: dc.port },
      abortSignal,
    )
    conn.setNoDelay(true)
    conn.setKeepAlive(true)
    return conn
  }

  packetCodec() {
    return new IntermediatePacketCodec()
  }
}

export type HttpProxyMtOptions = HttpProxySettings & {
  tls?: boolean
}

export class HttpProxyMtTransport implements TelegramTransport {
  private readonly proxy: HttpProxyMtOptions

  constructor(proxy: HttpProxyMtOptions) {
    this.proxy = proxy
  }

  async connect(dc: BasicDcOption, abortSignal: AbortSignal) {
    const conn = this.proxy.tls
      ? await connectTls(
          {
            address: this.proxy.host,
            port: this.proxy.port,
          },
          abortSignal,
        )
      : await connectTcp(
          { address: this.proxy.host, port: this.proxy.port },
          abortSignal,
        )
    conn.setNoDelay(true)
    conn.setKeepAlive(true)
    return performHandshakeWithAbort(conn, abortSignal, () =>
      performHttpProxyHandshake(conn, conn, this.proxy, {
        address: dc.ipAddress,
        port: dc.port,
      }),
    )
  }

  packetCodec() {
    return new IntermediatePacketCodec()
  }
}

export class SocksProxyMtTransport implements TelegramTransport {
  private readonly proxy: SocksProxySettings

  constructor(proxy: SocksProxySettings) {
    this.proxy = proxy
  }

  async connect(dc: BasicDcOption, abortSignal: AbortSignal) {
    const conn = await connectTcp(
      { address: this.proxy.host, port: this.proxy.port },
      abortSignal,
    )
    conn.setNoDelay(true)
    conn.setKeepAlive(true)
    return performHandshakeWithAbort(conn, abortSignal, () =>
      performSocksHandshake(conn, conn, this.proxy, {
        address: dc.ipAddress,
        port: dc.port,
      }),
    )
  }

  packetCodec() {
    return new IntermediatePacketCodec()
  }
}

export const buildMtTransport = (
  proxyUrl?: string | null,
): TelegramTransport => {
  if (!proxyUrl) {
    return new NodeTcpMtTransport()
  }
  const url = new URL(proxyUrl)
  const port = Number(url.port)
  const auth =
    url.username || url.password
      ? {
          user: decodeURIComponent(url.username),
          password: decodeURIComponent(url.password),
        }
      : undefined
  if (url.protocol === "socks5:" || url.protocol === "socks4:") {
    return new SocksProxyMtTransport({
      host: url.hostname,
      port: port || 1080,
      version: url.protocol === "socks4:" ? 4 : 5,
      ...(auth ? { user: auth.user, password: auth.password } : {}),
    })
  }
  if (url.protocol === "http:" || url.protocol === "https:") {
    return new HttpProxyMtTransport({
      host: url.hostname,
      port: port || (url.protocol === "https:" ? 443 : 8080),
      tls: url.protocol === "https:",
      ...(auth ? { user: auth.user, password: auth.password } : {}),
    })
  }
  throw new Error(`Unsupported Telegram proxy protocol: ${url.protocol}`)
}

export type CreateMtClientOptions = {
  apiId: number
  apiHash: string
  proxyUrl?: string | null
  disableUpdates?: boolean
}

export const createMtClient = (
  options: CreateMtClientOptions,
): TelegramClient =>
  new TelegramClient({
    client: new BaseTelegramClient({
      apiId: options.apiId,
      apiHash: options.apiHash,
      storage: new MemoryStorage(),
      crypto: new EmbeddedNodeCryptoProvider(),
      platform: new PinoNodePlatform(),
      transport: buildMtTransport(options.proxyUrl),
      disableUpdates: options.disableUpdates,
    }),
    disableUpdates: options.disableUpdates,
  })
