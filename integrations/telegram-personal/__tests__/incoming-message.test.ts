import type { Context } from "@chatbotx.io/sdk"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  receiveMessage,
  toIncomingMessage,
} from "../src/handlers/message/incoming-message"
import type {
  TelegramPersonalAuthValue,
  TelegramPersonalMessagePayload,
} from "../src/schema"

const storeIncomingImage = vi.hoisted(() => vi.fn())
vi.mock("@chatbotx.io/utils/store-incoming-image", () => ({
  storeIncomingImage,
  toStoredMediaFields: (stored: Record<string, unknown>) => ({
    originPath: stored.originPath,
    mimeType: stored.mimeType,
    size: stored.size,
  }),
}))

const downloadAsBuffer = vi.hoisted(() => vi.fn())
vi.mock("../src/lib/with-api", () => ({
  withTelegramApi: (
    _ctx: unknown,
    call: (client: { downloadAsBuffer: typeof downloadAsBuffer }) => unknown,
  ) => call({ downloadAsBuffer }),
}))

const makeCtx = (overrides: Partial<Context<TelegramPersonalAuthValue>> = {}) =>
  ({
    storagePrefix: "workspace/1",
    uploader: { putObject: vi.fn() },
    auth: {} as TelegramPersonalAuthValue,
    platform: {} as Context<TelegramPersonalAuthValue>["platform"],
    ...overrides,
  }) as Context<TelegramPersonalAuthValue>

const makePayload = (
  overrides: Partial<TelegramPersonalMessagePayload> = {},
): TelegramPersonalMessagePayload => ({
  kind: "message",
  threadType: "user",
  peerType: "user",
  chatKind: "dm",
  threadId: "123456",
  msgId: "42",
  senderId: "123456",
  senderIsBot: false,
  fromSelf: false,
  senderName: "Alice Nguyen",
  senderUsername: "aliceng",
  ts: 1_700_000_000_000,
  msgKind: "text",
  text: "Xin chào",
  ...overrides,
})

const webpBytes = Buffer.from([
  0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
])
const webmBytes = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81])
const jpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])

beforeEach(() => {
  storeIncomingImage.mockReset()
  downloadAsBuffer.mockReset()
  storeIncomingImage.mockImplementation(async ({ mimeType, bytes }) => ({
    originPath: "workspace/1/stored",
    mimeType,
    size: bytes.length,
  }))
})

describe("telegram-personal incoming messages", () => {
  it("normalizes 1:1 text message with per-thread unique sourceId and username", async () => {
    const result = await receiveMessage({
      ctx: makeCtx(),
      data: { payload: makePayload(), headers: {} },
    })

    expect(result).not.toBeNull()
    expect(result?.message.sourceId).toBe("123456:42")
    expect(result?.message.messageType).toBe("incoming")
    expect(result?.message.text).toBe("Xin chào")
    expect(result?.contact).toEqual({
      sourceId: "123456",
      firstName: "Alice Nguyen",
      sourceUsername: "aliceng",
    })
  })

  it("drops own-send echo before downloading or storing media", async () => {
    const take = vi.fn().mockResolvedValue("1")
    const result = await receiveMessage({
      ctx: makeCtx({ ephemeral: { take, put: vi.fn() } as never }),
      data: {
        payload: makePayload({ fromSelf: true, senderId: "999", msgId: "77" }),
        headers: {},
      },
    })

    expect(take).toHaveBeenCalledWith("own:123456:77")
    expect(result).toBeNull()
    expect(downloadAsBuffer).not.toHaveBeenCalled()
  })

  it("stores photo using 'media' profile and keeps caption", async () => {
    downloadAsBuffer.mockResolvedValue(jpegBytes)
    const msg = await toIncomingMessage(
      makeCtx(),
      makePayload({
        msgKind: "photo",
        text: "Báo giá mới",
        media: {
          kind: "photo",
          fileId: "photo-1",
          mimeType: "image/jpeg",
          width: 800,
          height: 600,
        },
      }),
    )

    expect(storeIncomingImage).toHaveBeenCalledWith(
      expect.objectContaining({
        mimeType: "image/jpeg",
        profile: "media",
        acl: "public-read",
      }),
    )
    expect(msg.text).toBe("Báo giá mới")
    expect(msg.attachments).toHaveLength(1)
    expect(msg.attachments?.[0]?.isPhotoMessage).toBe(true)
  })

  it("stores .webp sticker with 'original' profile", async () => {
    downloadAsBuffer.mockResolvedValue(webpBytes)
    const msg = await toIncomingMessage(
      makeCtx(),
      makePayload({
        msgKind: "sticker",
        text: null,
        media: {
          kind: "sticker",
          stickerFormat: "webp",
          fileId: "stk-webp",
          mimeType: "image/webp",
        },
      }),
    )

    expect(storeIncomingImage).toHaveBeenCalledWith(
      expect.objectContaining({
        mimeType: "image/webp",
        profile: "original",
      }),
    )
    expect(msg.attachments?.[0]?.fileType).toBe("image")
  })

  it("maps .webm video sticker to fileType='gif' with video/webm", async () => {
    downloadAsBuffer.mockResolvedValue(webmBytes)
    const msg = await toIncomingMessage(
      makeCtx(),
      makePayload({
        msgKind: "sticker",
        text: null,
        media: {
          kind: "sticker",
          stickerFormat: "webm",
          fileId: "stk-webm",
          mimeType: "video/webm",
        },
      }),
    )

    expect(msg.attachments?.[0]?.fileType).toBe("gif")
    expect(msg.attachments?.[0]?.mimeType).toBe("video/webm")
  })

  it("maps .tgs sticker thumbnail to image/webp and falls back to [sticker] when missing thumb", async () => {
    downloadAsBuffer.mockResolvedValue(webpBytes)
    const withThumb = await toIncomingMessage(
      makeCtx(),
      makePayload({
        msgKind: "sticker",
        text: null,
        media: {
          kind: "sticker",
          stickerFormat: "tgs",
          fileId: "stk-tgs-thumb",
          mimeType: "image/webp",
          hasThumb: true,
        },
      }),
    )
    expect(withThumb.attachments?.[0]?.fileType).toBe("image")

    const noThumb = await toIncomingMessage(
      makeCtx(),
      makePayload({
        msgKind: "sticker",
        text: null,
        media: {
          kind: "sticker",
          stickerFormat: "tgs",
          fileId: "stk-tgs",
          hasThumb: false,
        },
      }),
    )
    expect(noThumb.attachments).toEqual([])
    expect(noThumb.text).toBe("[sticker]")
  })

  it("prefixes group/channel threads with group: and sets telegramGroupSender", async () => {
    const result = await receiveMessage({
      ctx: makeCtx(),
      data: {
        payload: makePayload({
          threadType: "group",
          peerType: "channel",
          chatKind: "supergroup",
          threadId: "-100555666",
          msgId: "12",
          senderId: "777",
          senderName: "Minh",
          senderUsername: "minhdev",
          mentions: [{ uid: "self-1", pos: 0, len: 4 }],
        }),
        headers: {},
      },
    })

    expect(result?.contact).toEqual({ sourceId: "group:-100555666" })
    expect(result?.message.sourceId).toBe("group:-100555666:12")
    expect(result?.message.contentAttributes).toMatchObject({
      chatKind: "supergroup",
      telegramGroupSender: {
        uid: "777",
        name: "Minh",
        username: "minhdev",
      },
      mentions: [{ uid: "self-1", pos: 0, len: 4 }],
    })
  })

  it("formats location and contact card messages cleanly", async () => {
    const loc = await toIncomingMessage(
      makeCtx(),
      makePayload({
        msgKind: "location",
        text: null,
        location: { latitude: 10.776, longitude: 106.7, label: "Office" },
      }),
    )
    expect(loc.text).toContain("Office")
    expect(loc.text).toContain("10.776,106.7")

    const card = await toIncomingMessage(
      makeCtx(),
      makePayload({
        msgKind: "contact",
        text: null,
        contactCard: {
          firstName: "Nam",
          lastName: "Tran",
          phoneNumber: "+84901",
        },
      }),
    )
    expect(card.text).toBe("Nam Tran\n+84901")
  })
})
