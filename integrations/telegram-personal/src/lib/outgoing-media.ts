import {
  baseContentType,
  guardedGet,
  readCapped,
} from "@chatbotx.io/business/net/guarded-get"
import { ChannelError, ChannelErrorCategory } from "@chatbotx.io/sdk"
import { sniffMediaMimeType } from "./sticker"

/** Maximum file size fetched from ChatbotX CDN for outgoing Telegram sends. */
const MAX_OUTGOING_MEDIA_BYTES = 50 * 1024 * 1024
const DOWNLOAD_TIMEOUT_MS = 30_000
const MAX_REDIRECTS = 3

const EXTENSION_PATTERN = /^[a-z0-9]{1,8}$/
const UNSAFE_NAME_CHARACTERS = /[^\p{L}\p{N}._ -]/gu

const EXTENSION_BY_MIME: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "audio/aac": "aac",
  "audio/ogg": "ogg",
  "application/pdf": "pdf",
}

export type OutgoingMediaKind =
  | "image"
  | "gif"
  | "video"
  | "audio"
  | "voice"
  | "file"

export type LoadedOutgoingMedia = {
  kind: OutgoingMediaKind
  bytes: Buffer
  fileName: string
  mimeType: string
}

const invalid = (message: string): ChannelError =>
  new ChannelError(message, ChannelErrorCategory.PAYLOAD_INVALID, {
    type: "telegramPersonalError",
  })

const extensionFromPath = (url: string): string | undefined => {
  try {
    const last = new URL(url).pathname.split("/").pop() ?? ""
    const dot = last.lastIndexOf(".")
    if (dot <= 0) {
      return
    }
    const ext = last.slice(dot + 1).toLowerCase()
    return EXTENSION_PATTERN.test(ext) ? ext : undefined
  } catch {
    return
  }
}

const baseNameFromPath = (url: string): string | undefined => {
  try {
    const last = decodeURIComponent(
      new URL(url).pathname.split("/").pop() ?? "",
    )
    const dot = last.lastIndexOf(".")
    const stem = (dot > 0 ? last.slice(0, dot) : last)
      .replace(UNSAFE_NAME_CHARACTERS, "_")
      .slice(0, 80)
      .trim()
    return stem || undefined
  } catch {
    return
  }
}

export const buildOutgoingFileName = (input: {
  url: string
  mimeType: string
  kind: OutgoingMediaKind
  preferredName?: string | null
}): string => {
  if (input.preferredName?.trim()) {
    const clean = input.preferredName
      .trim()
      .replace(UNSAFE_NAME_CHARACTERS, "_")
      .slice(0, 120)
    if (clean) {
      return clean
    }
  }
  const fromMime = EXTENSION_BY_MIME[input.mimeType]
  const fromPath = extensionFromPath(input.url)
  let ext = fromPath ?? fromMime ?? "bin"
  if (input.kind === "gif" && !["gif", "mp4", "webm"].includes(ext)) {
    ext = fromMime ?? "mp4"
  } else if (
    input.kind === "image" &&
    !["jpg", "jpeg", "png", "webp"].includes(ext)
  ) {
    ext = fromMime ?? "jpg"
  } else if (input.kind === "video" && !["mp4", "mov", "webm"].includes(ext)) {
    ext = fromMime ?? "mp4"
  }
  const stem = baseNameFromPath(input.url) ?? input.kind
  return `${stem}.${ext}`
}

/** Downloads an outgoing media URL through the SSRF-vetted HTTP fetcher. */
export const loadOutgoingMedia = async (
  url: string,
  kind: OutgoingMediaKind,
  preferredName?: string | null,
): Promise<LoadedOutgoingMedia> => {
  const signal = AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)
  const { finalUrl, response } = await guardedGet({
    start: url,
    headers: { accept: "*/*" },
    maxRedirects: MAX_REDIRECTS,
    signal,
    fail: (failure) =>
      failure === "timeout" || failure === "unreachable"
        ? new ChannelError(
            `Could not download ${url} (${failure})`,
            ChannelErrorCategory.NETWORK_ERROR,
            { type: "telegramPersonalError" },
          )
        : invalid(`Cannot send ${url}: ${failure}`),
  })
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined)
    throw invalid(`Downloading ${url} answered HTTP ${response.status}`)
  }
  const bytes = await readCapped(response, MAX_OUTGOING_MEDIA_BYTES, () =>
    invalid(`${url} is larger than ${MAX_OUTGOING_MEDIA_BYTES} bytes`),
  )
  if (bytes.length === 0) {
    throw invalid(`${url} is empty`)
  }
  const headerMime = baseContentType(response.headers.get("content-type"))
  const mimeType =
    sniffMediaMimeType(bytes) ?? (headerMime || "application/octet-stream")
  const fileName = buildOutgoingFileName({
    url: finalUrl,
    mimeType,
    kind,
    preferredName,
  })
  return { kind, bytes, fileName, mimeType }
}
