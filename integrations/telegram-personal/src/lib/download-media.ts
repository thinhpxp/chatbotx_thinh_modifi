import type { FileDownloadLocation } from "@mtcute/core"
import type { TelegramClient } from "@mtcute/core/client.js"

export const DEFAULT_MEDIA_DOWNLOAD_TIMEOUT_MS = 15_000
export const DEFAULT_MEDIA_STALL_TIMEOUT_MS = 10_000

const PERSISTENT_ID_VERSION_OLD = 2
const PERSISTENT_ID_VERSION_3 = 3
const PERSISTENT_ID_VERSION_4 = 4

const telegramRleDecode = (buf: Uint8Array): Buffer => {
  const out: number[] = []
  let prev = -1
  for (const cur of buf) {
    if (prev === 0) {
      for (let j = 0; j < cur; j += 1) {
        out.push(0)
      }
      prev = -1
    } else {
      if (prev !== -1) {
        out.push(prev)
      }
      prev = cur
    }
  }
  if (prev !== -1) {
    out.push(prev)
  }
  return Buffer.from(out)
}

/**
 * Extracts `dcId` from a serialized Telegram `fileId` string.
 * `@mtcute/core`'s `_normalizeFileDownloadLocation` omits `parsed.dcId` when
 * given a `string` fileId, forcing an extra `FILE_MIGRATE` or wrong-DC retry;
 * passing `dcId` explicitly routes `upload.getFile` straight to the media DC.
 */
export const extractTelegramFileDcId = (fileId: string): number | undefined => {
  if (!fileId) {
    return
  }
  try {
    const raw = Buffer.from(fileId, "base64url")
    if (raw.length < 4) {
      return
    }
    const last = raw.at(-1)
    let payloadEnd = raw.length
    if (last === PERSISTENT_ID_VERSION_4) {
      payloadEnd = raw.length - 2
    } else if (
      last === PERSISTENT_ID_VERSION_OLD ||
      last === PERSISTENT_ID_VERSION_3
    ) {
      payloadEnd = raw.length - 1
    } else {
      return
    }
    if (payloadEnd <= 0) {
      return
    }
    const decoded = telegramRleDecode(raw.subarray(0, payloadEnd))
    if (decoded.length < 8) {
      return
    }
    const dcId = decoded.readInt32LE(4)
    return dcId >= 1 && dcId <= 10 ? dcId : undefined
  } catch {
    return
  }
}

export type DownloadTelegramMediaOptions = {
  fileSize?: number
  timeoutMs?: number
  stallTimeoutMs?: number
}

/**
 * Bounded Telegram media download. `@mtcute/core`'s `downloadAsIterable`
 * hardcodes `maxRetryCount: Infinity` ("retry until explicitly aborted"), so
 * every media download MUST carry an `AbortController` + hard outer timer to
 * guarantee BullMQ worker slots never block indefinitely on `-503: Timeout`.
 */
export const downloadTelegramFileWithTimeout = async (
  client: Pick<TelegramClient, "downloadAsBuffer">,
  location: FileDownloadLocation,
  options?: DownloadTelegramMediaOptions,
): Promise<Buffer> => {
  const timeoutMs = options?.timeoutMs ?? DEFAULT_MEDIA_DOWNLOAD_TIMEOUT_MS
  const stallTimeoutMs =
    options?.stallTimeoutMs ?? DEFAULT_MEDIA_STALL_TIMEOUT_MS
  const dcId =
    typeof location === "string" ? extractTelegramFileDcId(location) : undefined
  const fileSize =
    options?.fileSize && options.fileSize > 0 ? options.fileSize : undefined

  const controller = new AbortController()
  const timeoutError = new Error(
    `Telegram media download timed out after ${timeoutMs}ms`,
  )
  let timer: ReturnType<typeof setTimeout> | undefined

  try {
    const bytes = await Promise.race([
      client.downloadAsBuffer(location, {
        ...(dcId ? { dcId } : {}),
        ...(fileSize ? { fileSize } : {}),
        abortSignal: controller.signal,
        stallTimeout: stallTimeoutMs,
      }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort(timeoutError)
          reject(timeoutError)
        }, timeoutMs)
      }),
    ])
    return Buffer.from(bytes)
  } finally {
    if (timer) {
      clearTimeout(timer)
    }
  }
}
