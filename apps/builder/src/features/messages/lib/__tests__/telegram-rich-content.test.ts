import { describe, expect, it } from "vitest"
import {
  buildTelegramRenderedBlocks,
  detectFallbackTelegramEntities,
  extractMessageSourceMsgId,
  parseTelegramBotMeta,
  parseTelegramButtons,
  parseTelegramEntities,
  parseTelegramQuoteMeta,
  resolveQuoteFromMessage,
  toSafeTelegramHref,
} from "../telegram-rich-content"

describe("telegram-rich-content", () => {
  it("sanitizes Telegram URLs and drops dangerous schemes", () => {
    expect(toSafeTelegramHref("https://example.com/a")).toBe(
      "https://example.com/a",
    )
    expect(toSafeTelegramHref("tg://user?id=12345")).toBe("tg://user?id=12345")
    expect(toSafeTelegramHref("t.me/chatbotx")).toBe("https://t.me/chatbotx")
    expect(toSafeTelegramHref("javascript:alert(1)")).toBeNull()
    expect(toSafeTelegramHref("data:text/html,xss")).toBeNull()
  })

  it("splits overlapping bold + text_link entities and blocks cleanly", () => {
    const text = "Click docs\nQuote line\nconst x = 1"
    const entities = parseTelegramEntities({
      telegramEntities: [
        { kind: "bold", offset: 6, length: 4 },
        {
          kind: "text_link",
          offset: 6,
          length: 4,
          url: "https://chatbotx.io/docs",
        },
        { kind: "text_link", offset: 0, length: 5, url: "javascript:bad()" },
        { kind: "blockquote", offset: 11, length: 10 },
        { kind: "pre", offset: 22, length: 11, language: "ts" },
      ],
    })

    expect(entities).toHaveLength(4)
    const blocks = buildTelegramRenderedBlocks(text, entities)
    expect(blocks).toHaveLength(4)
    expect(blocks[0]?.slices).toEqual([
      expect.objectContaining({ text: "Click ", href: null, bold: false }),
      expect.objectContaining({
        text: "docs",
        href: "https://chatbotx.io/docs",
        bold: true,
      }),
      expect.objectContaining({ text: "\n", href: null }),
    ])
    expect(blocks[1]?.blockType).toBe("blockquote")
    expect(blocks[2]?.blockType).toBe("inline")
    expect(blocks[3]?.blockType).toBe("pre")
    expect(blocks[3]?.language).toBe("ts")
  })

  it("detects URLs and bot commands in previously-synced plain text messages", () => {
    const detected = detectFallbackTelegramEntities(
      "Run /start or visit t.me/demo and https://example.com/help.",
    )
    expect(detected.map((e) => e.kind)).toEqual(["bot_command", "url", "url"])
    expect(detected[1]?.url).toBe("https://t.me/demo")
    expect(detected[2]?.url).toBe("https://example.com/help")
  })

  it("parses bot metadata and keyboard rows defensively", () => {
    const attrs = {
      chatKind: "bot",
      senderIsBot: true,
      telegramEdited: true,
      viaBot: { id: "777", displayName: "Inline Bot", username: "inline_bot" },
      telegramButtons: {
        markupType: "inline",
        rows: [
          [
            { text: "Open", kind: "url", url: "https://example.com" },
            { text: "Bad", kind: "url", url: "javascript:void(0)" },
            { text: "Go", kind: "callback", callbackData: "AQID" },
          ],
        ],
      },
    }

    expect(parseTelegramBotMeta(attrs)).toEqual({
      chatKind: "bot",
      senderIsBot: true,
      isEdited: true,
      viaBot: { id: "777", displayName: "Inline Bot", username: "inline_bot" },
    })

    const markup = parseTelegramButtons(attrs)
    expect(markup?.markupType).toBe("inline")
    expect(markup?.rows[0]?.[0]?.url).toBe("https://example.com")
    expect(markup?.rows[0]?.[1]?.url).toBeUndefined()
    expect(markup?.rows[0]?.[2]?.callbackData).toBe("AQID")
  })

  it("extracts source msgId and resolves missing quote fields from conversation messages", () => {
    expect(extractMessageSourceMsgId("group:-10012345:678")).toBe("678")
    expect(extractMessageSourceMsgId("998877:12")).toBe("12")
    expect(extractMessageSourceMsgId("abc-non-numeric")).toBeNull()

    const rawQuote = parseTelegramQuoteMeta({
      quote: { msgId: "678", senderName: null, text: null },
    })
    expect(rawQuote).toEqual({
      msgId: "678",
      senderId: null,
      senderName: null,
      text: null,
      entities: [],
      mediaKind: null,
      thumbnailUrl: null,
      isQuote: false,
    })
    if (!rawQuote) {
      throw new Error("Expected parsed quote")
    }

    const resolvedFromGroup = resolveQuoteFromMessage(
      rawQuote,
      {
        messageType: "incoming",
        text: "Original link",
        contentAttributes: {
          groupSender: { displayName: "Lan Tran" },
          telegramEntities: [
            {
              kind: "text_link",
              offset: 9,
              length: 4,
              url: "https://example.com",
            },
          ],
        },
        attachments: [
          {
            fileType: "image",
            mimeType: "image/jpeg",
            url: "https://cdn.example.com/pic.jpg",
          },
        ],
      },
      "You",
    )
    expect(resolvedFromGroup.senderName).toBe("Lan Tran")
    expect(resolvedFromGroup.text).toBe("Original link")
    expect(resolvedFromGroup.mediaKind).toBe("photo")
    expect(resolvedFromGroup.thumbnailUrl).toBe(
      "https://cdn.example.com/pic.jpg",
    )
    expect(resolvedFromGroup.entities).toHaveLength(1)

    const resolvedOutgoingMedia = resolveQuoteFromMessage(
      rawQuote,
      {
        messageType: "outgoing",
        text: null,
        attachments: [{ fileType: "video", mimeType: "video/mp4" }],
      },
      "You",
    )
    expect(resolvedOutgoingMedia.senderName).toBe("You")
    expect(resolvedOutgoingMedia.mediaKind).toBe("video")
  })
})
