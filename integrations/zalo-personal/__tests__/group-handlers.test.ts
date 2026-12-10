import type { Context } from "@chatbotx.io/sdk"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ThreadType } from "zca-js"
import { contactHandlers } from "../src/handlers/contact"
import { conversationHandlers } from "../src/handlers/conversation"
import { receiveMessage } from "../src/handlers/message/incoming-message"
import { sendMessage } from "../src/handlers/message/outgoing-message"
import {
  buildZaloGroupSourceId,
  parseZaloThreadTarget,
} from "../src/lib/thread-target"
import type { ZaloPersonalAuthValue } from "../src/schema"

const fakeApi = vi.hoisted(() => ({
  sendMessage: vi.fn(),
  sendTypingEvent: vi.fn(),
  getUserInfo: vi.fn(),
  getGroupInfo: vi.fn(),
  getGroupMembersInfo: vi.fn(),
  getAllGroups: vi.fn(),
}))

vi.mock("../src/lib/with-api", () => ({
  withZaloApi: async (
    _ctx: unknown,
    fn: (api: typeof fakeApi) => Promise<unknown>,
  ) => await fn(fakeApi),
}))

const ctx = {
  storagePrefix: "workspace/1",
  uploader: { putObject: vi.fn() },
  auth: {
    authType: "custom",
    zaloUserId: "owner-1",
    session: {
      cookie: [{ key: "k", value: "v" }],
      imei: "imei-1",
      userAgent: "ua",
    },
  },
  platform: {} as Context<ZaloPersonalAuthValue>["platform"],
} as Context<ZaloPersonalAuthValue>

describe("zalo-personal group handlers", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    fakeApi.sendMessage.mockResolvedValue({
      message: { msgId: 1001 },
      attachment: [],
    })
  })

  it("parses group vs user thread targets", () => {
    expect(buildZaloGroupSourceId("987")).toBe("group:987")
    expect(parseZaloThreadTarget("group:987")).toEqual({
      threadId: "987",
      threadType: ThreadType.Group,
    })
    expect(parseZaloThreadTarget("user-123")).toEqual({
      threadId: "user-123",
      threadType: ThreadType.User,
    })
  })

  it("maps incoming group message without prefixing text and carries sender/mentions/quote", async () => {
    const result = await receiveMessage({
      ctx,
      data: {
        integrationType: "zaloPersonal",
        integrationIdentifier: "owner-1",
        payload: {
          kind: "message",
          threadType: "group",
          msgId: "gm-1",
          cliMsgId: "gc-1",
          threadId: "g-555",
          senderId: "u-777",
          fromSelf: false,
          senderName: "Lan",
          ts: 1_700_000_000_000,
          msgType: "webchat",
          content: "@Bot chào nhóm",
          mentions: [{ uid: "owner-1", pos: 0, len: 4, type: 0 }],
          quote: {
            msgId: "gm-0",
            cliMsgId: "gc-0",
            senderId: "u-888",
            senderName: "Hùng",
            text: "Xin chào",
          },
        },
      },
    })

    expect(result).not.toBeNull()
    expect(result?.contact).toEqual({ sourceId: "group:g-555" })
    expect(result?.message.text).toBe("@Bot chào nhóm")
    expect(result?.message.contentAttributes).toMatchObject({
      zaloGroupSender: { uid: "u-777", name: "Lan" },
      mentions: [{ uid: "owner-1", pos: 0, len: 4, type: 0 }],
      quote: {
        msgId: "gm-0",
        cliMsgId: "gc-0",
        senderId: "u-888",
        senderName: "Hùng",
        text: "Xin chào",
      },
    })
  })

  it("sends outgoing message to ThreadType.Group with mentions and quote", async () => {
    const out = await sendMessage({
      ctx,
      data: {
        contact: { id: "c-1", sourceId: "group:g-555" } as never,
        message: {
          id: "m-1",
          workspaceId: "w-1",
          conversationId: "conv-1",
          contentType: "text",
          messageType: "outgoing",
          text: "@Lan đã tiếp nhận",
          contentAttributes: {
            mentions: [{ uid: "u-777", pos: 0, len: 4, type: 0 }],
            quote: {
              msgId: "gm-1",
              cliMsgId: "gc-1",
              senderId: "u-777",
              text: "@Bot chào nhóm",
              ts: "1700000000000",
            },
          },
        },
      },
    })

    expect(out).toEqual({ messageIds: ["1001"], sentCount: 1 })
    expect(fakeApi.sendMessage).toHaveBeenCalledWith(
      {
        msg: "@Lan đã tiếp nhận",
        mentions: [{ pos: 0, uid: "u-777", len: 4 }],
        quote: {
          content: "@Bot chào nhóm",
          msgType: "webchat",
          propertyExt: undefined,
          uidFrom: "u-777",
          msgId: "gm-1",
          cliMsgId: "gc-1",
          ts: "1700000000000",
          ttl: 0,
        },
      },
      "g-555",
      ThreadType.Group,
    )
  })

  it("sends typing event to ThreadType.Group", async () => {
    await conversationHandlers.sendTyping?.({
      ctx,
      data: {
        contact: { id: "c-1", sourceId: "group:g-555" } as never,
        conversation: { id: "conv-1" } as never,
        typing: true,
      },
    })
    expect(fakeApi.sendTypingEvent).toHaveBeenCalledWith(
      "g-555",
      ThreadType.Group,
    )
  })

  it("resolves group profile with getGroupInfo when sourceId has group: prefix", async () => {
    fakeApi.getGroupInfo.mockResolvedValue({
      gridInfoMap: {
        "g-555": {
          groupId: "g-555",
          name: "Nhóm VIP",
          fullAvt: "https://zalo.me/group-full.jpg",
          avt: "https://zalo.me/group.jpg",
        },
      },
    })

    const profile = await contactHandlers.getProfile?.({
      ctx,
      data: { sourceId: "group:g-555" },
    })

    expect(fakeApi.getGroupInfo).toHaveBeenCalledWith("g-555")
    expect(profile).toEqual({
      sourceId: "group:g-555",
      firstName: "Nhóm VIP",
      avatar: "https://zalo.me/group-full.jpg",
    })
  })

  it("preserves quote on incoming 1:1 DM without adding zaloGroupSender", async () => {
    const result = await receiveMessage({
      ctx,
      data: {
        integrationType: "zaloPersonal",
        integrationIdentifier: "owner-1",
        payload: {
          kind: "message",
          threadType: "user",
          msgId: "dm-2",
          cliMsgId: "dc-2",
          threadId: "user-123",
          senderId: "user-123",
          fromSelf: false,
          ts: 1_700_000_100_000,
          msgType: "webchat",
          content: "Em trả lời tin nhắn này nhé",
          quote: {
            msgId: "dm-1",
            cliMsgId: "dc-1",
            senderId: "owner-1",
            senderName: "Shop",
            text: "Anh xác nhận đơn giúp em",
          },
        },
      },
    })

    expect(result).not.toBeNull()
    expect(result?.contact).toEqual({ sourceId: "user-123" })
    expect(result?.message.text).toBe("Em trả lời tin nhắn này nhé")
    expect(result?.message.contentAttributes?.zaloGroupSender).toBeUndefined()
    expect(result?.message.contentAttributes?.quote).toEqual({
      msgId: "dm-1",
      cliMsgId: "dc-1",
      senderId: "owner-1",
      senderName: "Shop",
      text: "Anh xác nhận đơn giúp em",
    })
  })

  it("sends outgoing 1:1 DM quote resolving uidFrom for contact and self messages", async () => {
    await sendMessage({
      ctx,
      data: {
        contact: { id: "c-2", sourceId: "user-123" } as never,
        message: {
          id: "m-2",
          workspaceId: "w-1",
          conversationId: "conv-2",
          contentType: "text",
          messageType: "outgoing",
          text: "Dạ vâng ạ",
          contentAttributes: {
            quote: {
              msgId: "dm-1",
              cliMsgId: "dc-1",
              text: "Shop check giúp mình nhé",
              ts: "1700000000000",
            },
          },
        },
      },
    })

    expect(fakeApi.sendMessage).toHaveBeenLastCalledWith(
      {
        msg: "Dạ vâng ạ",
        mentions: undefined,
        quote: {
          content: "Shop check giúp mình nhé",
          msgType: "webchat",
          propertyExt: undefined,
          uidFrom: "user-123",
          msgId: "dm-1",
          cliMsgId: "dc-1",
          ts: "1700000000000",
          ttl: 0,
        },
      },
      "user-123",
      ThreadType.User,
    )

    await sendMessage({
      ctx,
      data: {
        contact: { id: "c-2", sourceId: "user-123" } as never,
        message: {
          id: "m-3",
          workspaceId: "w-1",
          conversationId: "conv-2",
          contentType: "text",
          messageType: "outgoing",
          text: "Em bổ sung thông tin đơn này ạ",
          contentAttributes: {
            quote: {
              msgId: "dm-own-1",
              fromSelf: true,
              text: "Mã đơn #9921",
              ts: "1700000005000",
            },
          },
        },
      },
    })

    expect(fakeApi.sendMessage).toHaveBeenLastCalledWith(
      {
        msg: "Em bổ sung thông tin đơn này ạ",
        mentions: undefined,
        quote: {
          content: "Mã đơn #9921",
          msgType: "webchat",
          propertyExt: undefined,
          uidFrom: "owner-1",
          msgId: "dm-own-1",
          cliMsgId: "dm-own-1",
          ts: "1700000005000",
          ttl: 0,
        },
      },
      "user-123",
      ThreadType.User,
    )
  })
})
