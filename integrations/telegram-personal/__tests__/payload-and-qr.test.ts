import type { Message } from "@mtcute/core"
import { describe, expect, it } from "vitest"
import { buildTelegramEditContentAttributesPatch } from "../src/handlers/message/incoming-message"
import { parseTelegramMessageSourceId } from "../src/lib/thread-target"
import { toTelegramPersonalPayload } from "../src/runtime/payload"
import { TelegramQrLoginError } from "../src/runtime/qr-login"

const fakeUser = (overrides: Record<string, unknown> = {}) => ({
  type: "user" as const,
  id: 222_333,
  firstName: "Binh",
  lastName: "Le",
  username: "binhle",
  isBot: false,
  isSelf: false,
  isDeleted: false,
  raw: { accessHash: "999" },
  ...overrides,
})

const fakeMessage = (overrides: Record<string, unknown> = {}): Message =>
  ({
    id: 501,
    isService: false,
    action: null,
    isOutgoing: false,
    isMention: false,
    text: "Hello",
    entities: [],
    date: new Date(1_700_000_000_000),
    chat: fakeUser(),
    sender: fakeUser(),
    media: null,
    replyToMessage: null,
    ...overrides,
  }) as unknown as Message

describe("telegram-personal payload normalization & QR login errors", () => {
  it("drops Saved Messages notes (chat.isSelf)", () => {
    const payload = toTelegramPersonalPayload(
      fakeMessage({ chat: fakeUser({ isSelf: true, id: 100 }) }),
      { userId: "100", username: "owner" },
    )
    expect(payload).toBeNull()
  })

  it("marks 777000 and bots with senderIsBot=true and chatKind='bot'", () => {
    const payload = toTelegramPersonalPayload(
      fakeMessage({
        chat: fakeUser({ id: 777_000, firstName: "Telegram", username: null }),
        sender: fakeUser({
          id: 777_000,
          firstName: "Telegram",
          username: null,
        }),
      }),
      { userId: "100", username: "owner" },
    )
    expect(payload).not.toBeNull()
    expect(payload?.chatKind).toBe("bot")
    expect(payload?.senderIsBot).toBe(true)
  })

  it("marks non-admin broadcast channels readOnly=true", () => {
    const payload = toTelegramPersonalPayload(
      fakeMessage({
        chat: {
          type: "chat",
          chatType: "channel",
          id: -100_999_888,
          title: "News Channel",
          isCreator: false,
          isAdmin: false,
          raw: { accessHash: "555" },
        },
        sender: {
          type: "chat",
          id: -100_999_888,
          title: "News Channel",
          raw: { accessHash: "555" },
        },
      }),
      { userId: "100", username: "owner" },
    )
    expect(payload?.chatKind).toBe("channel")
    expect(payload?.readOnly).toBe(true)
    expect(payload?.threadType).toBe("group")
  })

  it("preserves machine-readable outcome on TelegramQrLoginError", () => {
    const err = new TelegramQrLoginError("failed", "Sai mật khẩu 2FA")
    expect(err.outcome).toBe("failed")
    expect(err.message).toBe("Sai mật khẩu 2FA")
  })

  it("extracts rich entities, safe links, inline/reply buttons, viaBot, and editTs", () => {
    const payload = toTelegramPersonalPayload(
      fakeMessage({
        text: "Click link or /help",
        editDate: new Date(1_700_000_500_000),
        viaBot: fakeUser({
          id: 888,
          isBot: true,
          firstName: "Helper",
          lastName: "",
          username: "helper_bot",
        }),
        entities: [
          {
            offset: 6,
            length: 4,
            params: { kind: "text_link", url: "https://example.com/docs" },
          },
          {
            offset: 6,
            length: 4,
            params: { kind: "bold" },
          },
          {
            offset: 0,
            length: 5,
            params: { kind: "text_link", url: "javascript:alert(1)" },
          },
          {
            offset: 14,
            length: 5,
            params: { kind: "bot_command" },
          },
        ],
        markup: {
          type: "inline",
          buttons: [
            [
              {
                _: "keyboardInlineButton",
                text: "Open Site",
                type: {
                  _: "inlineButtonTypeUrl",
                  url: "https://chatbotx.io",
                },
                style: { _: "keyboardButtonStyle", bgPrimary: true },
              },
              {
                _: "keyboardInlineButton",
                text: "Verify",
                type: {
                  _: "inlineButtonTypeCallback",
                  data: new Uint8Array([1, 2, 3]),
                },
              },
            ],
            [
              {
                _: "keyboardInlineButton",
                text: "Copy Code",
                type: {
                  _: "inlineButtonTypeCopy",
                  copyText: "ABC123",
                },
              },
            ],
          ],
        },
      }),
      { userId: "100", username: "owner" },
    )

    expect(payload?.entities).toEqual([
      {
        kind: "text_link",
        offset: 6,
        length: 4,
        url: "https://example.com/docs",
      },
      { kind: "bold", offset: 6, length: 4 },
      { kind: "bot_command", offset: 14, length: 5 },
    ])
    expect(payload?.viaBot).toEqual({
      id: "888",
      displayName: "Helper",
      username: "helper_bot",
    })
    expect(payload?.editTs).toBe(1_700_000_500_000)
    expect(payload?.buttons).toEqual({
      markupType: "inline",
      rows: [
        [
          {
            text: "Open Site",
            kind: "url",
            url: "https://chatbotx.io",
            variant: "primary",
          },
          {
            text: "Verify",
            kind: "callback",
            callbackData: Buffer.from([1, 2, 3]).toString("base64url"),
          },
        ],
        [
          {
            text: "Copy Code",
            kind: "copy",
            copyText: "ABC123",
          },
        ],
      ],
    })

    if (!payload) {
      throw new Error("Expected normalized payload")
    }
    const patch = buildTelegramEditContentAttributesPatch(payload)
    expect(patch.telegramEdited).toBe(true)
    expect(patch.telegramEntities).toHaveLength(3)
    expect(patch.telegramButtons).toEqual(payload?.buttons)
  })

  it("parses DM and group Message.sourceId values cleanly", () => {
    expect(parseTelegramMessageSourceId("222333:99")).toEqual({
      threadId: "222333",
      isGroup: false,
      msgId: "99",
    })
    expect(parseTelegramMessageSourceId("group:-100555:42")).toEqual({
      threadId: "-100555",
      isGroup: true,
      msgId: "42",
    })
    expect(parseTelegramMessageSourceId("invalid")).toBeNull()
  })

  it("populates quote text, sender, entities, and media summary from resolvedReply for same-chat replies", () => {
    const repliedOriginal = fakeMessage({
      id: 420,
      text: "Check docs please",
      sender: fakeUser({
        id: 333_444,
        firstName: "An",
        lastName: "Nguyen",
        username: "annguyen",
      }),
      entities: [
        {
          offset: 6,
          length: 4,
          params: { kind: "bold" },
        },
      ],
    })
    const payload = toTelegramPersonalPayload(
      fakeMessage({
        id: 425,
        text: "Agreed!",
        replyToMessage: {
          id: 420,
          sender: null,
          quoteText: "",
          quoteEntities: [],
          isQuote: false,
        },
      }),
      { userId: "100", username: "owner" },
      repliedOriginal,
    )

    expect(payload?.quote).toEqual({
      msgId: "420",
      senderId: "333444",
      senderName: "An Nguyen",
      text: "Check docs please",
      entities: [{ kind: "bold", offset: 6, length: 4 }],
    })

    const mediaReply = fakeMessage({
      id: 430,
      text: "",
      sender: fakeUser({ id: 555, firstName: "Minh", lastName: "" }),
      media: {
        type: "sticker",
        sourceType: "static",
        fileId: "stk1",
        mimeType: "image/webp",
        thumbnails: [],
      },
    })
    const stickerReplyPayload = toTelegramPersonalPayload(
      fakeMessage({
        id: 431,
        text: "Haha",
        replyToMessage: {
          id: 430,
          sender: null,
          quoteText: "",
          quoteEntities: [],
          isQuote: false,
        },
      }),
      { userId: "100", username: "owner" },
      mediaReply,
    )

    expect(stickerReplyPayload?.quote).toEqual({
      msgId: "430",
      senderId: "555",
      senderName: "Minh",
      text: "[Sticker]",
      mediaKind: "sticker",
    })
  })
})
