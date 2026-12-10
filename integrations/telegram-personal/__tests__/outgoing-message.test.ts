import { stepTypes } from "@chatbotx.io/flow-config"
import type { Context } from "@chatbotx.io/sdk"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  groupOutgoingMedia,
  sendFlowStep,
  sendMessage,
  splitTelegramText,
} from "../src/handlers/message/outgoing-message"
import type { TelegramPersonalAuthValue } from "../src/schema"

const sendText = vi.hoisted(() => vi.fn())
const sendMedia = vi.hoisted(() => vi.fn())
const sendMediaGroup = vi.hoisted(() => vi.fn())
const resolvePeer = vi.hoisted(() => vi.fn())

vi.mock("../src/lib/with-api", () => ({
  withTelegramApi: (
    _ctx: unknown,
    call: (client: {
      sendText: typeof sendText
      sendMedia: typeof sendMedia
      sendMediaGroup: typeof sendMediaGroup
      resolvePeer: typeof resolvePeer
    }) => unknown,
  ) => call({ sendText, sendMedia, sendMediaGroup, resolvePeer }),
}))

const loadOutgoingMedia = vi.hoisted(() => vi.fn())
vi.mock("../src/lib/outgoing-media", () => ({
  loadOutgoingMedia,
}))

const put = vi.hoisted(() => vi.fn().mockResolvedValue(undefined))

const makeCtx = () =>
  ({
    storagePrefix: "workspace/1",
    uploader: { putObject: vi.fn() },
    ephemeral: { put, take: vi.fn() } as never,
    auth: {} as TelegramPersonalAuthValue,
    platform: {} as Context<TelegramPersonalAuthValue>["platform"],
  }) as Context<TelegramPersonalAuthValue>

beforeEach(() => {
  sendText.mockReset()
  sendMedia.mockReset()
  sendMediaGroup.mockReset()
  resolvePeer.mockReset()
  loadOutgoingMedia.mockReset()
  put.mockClear()

  resolvePeer.mockImplementation(async (id: number) => ({
    _: "inputPeerUser",
    userId: id,
  }))
  let seq = 100
  sendText.mockImplementation(async () => ({ id: ++seq }))
  sendMedia.mockImplementation(async () => ({ id: ++seq }))
  sendMediaGroup.mockImplementation(async (_peer: unknown, items: unknown[]) =>
    items.map(() => ({ id: ++seq })),
  )
  loadOutgoingMedia.mockImplementation(async (_url: string, kind: string) => ({
    kind,
    bytes: Buffer.from([1, 2, 3]),
    fileName: `${kind}.bin`,
    mimeType: kind === "image" ? "image/jpeg" : "application/octet-stream",
  }))
})

describe("telegram-personal outgoing messages", () => {
  it("splits text at 4096 characters along word/newline boundaries", () => {
    const line = `${"a".repeat(3000)}\n${"b".repeat(2500)}`
    const parts = splitTelegramText(line)
    expect(parts).toHaveLength(2)
    expect(parts[0]).toBe("a".repeat(3000))
    expect(parts[1]).toBe("b".repeat(2500))
  })

  it("batches consecutive images into albums of at most 10", () => {
    const items = Array.from({ length: 12 }, (_, idx) => ({
      kind: "image" as const,
      bytes: Buffer.from([idx]),
      fileName: `${idx}.jpg`,
      mimeType: "image/jpeg",
    }))
    const groups = groupOutgoingMedia(items)
    expect(groups.map((g) => g.length)).toEqual([10, 2])
  })

  it("sends text, records own-send key, and threads replyTo quote", async () => {
    const result = await sendMessage({
      ctx: makeCtx(),
      data: {
        contact: { id: "c1", sourceId: "group:-100555" },
        message: {
          text: "Chào nhóm",
          attachments: [],
          contentAttributes: { quote: { msgId: "88" } },
        },
      },
    })

    expect(sendText).toHaveBeenCalledWith(expect.anything(), "Chào nhóm", {
      replyTo: 88,
    })
    expect(put).toHaveBeenCalledWith("own:-100555:101", "1", 600)
    expect(result).toEqual({ messageIds: ["101"], sentCount: 1 })
  })

  it("sends sendMultipleImages flow step as Telegram album", async () => {
    const result = await sendFlowStep({
      ctx: makeCtx(),
      data: {
        contact: { id: "c1", sourceId: "123456" },
        step: {
          stepType: stepTypes.enum.sendMultipleImages,
          images: [
            { url: "https://cdn.test/1.jpg" },
            { url: "https://cdn.test/2.jpg" },
          ],
        } as never,
      },
    })

    expect(sendMediaGroup).toHaveBeenCalledTimes(1)
    expect(result.sentCount).toBe(2)
  })
})
