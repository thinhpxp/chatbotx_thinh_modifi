import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  findGroupById: vi.fn(),
  findByInboxIdForWorkspace: vi.fn(),
}))

vi.mock("@chatbotx.io/business", () => ({
  channelGroupService: {
    findById: mocks.findGroupById,
  },
  integrationZaloPersonalService: {
    findByInboxIdForWorkspace: mocks.findByInboxIdForWorkspace,
  },
}))

import {
  buildGroupReplyAttributes,
  evaluateGroupAutomationTrigger,
} from "../src/integration/handlers/automated-response/group-trigger"

const groupConversation = {
  id: "conv-1",
  workspaceId: "ws-1",
  groupId: "grp-1",
} as never

const dmConversation = {
  id: "conv-2",
  workspaceId: "ws-1",
  groupId: null,
} as never

const contactInbox = {
  id: "ci-1",
  inboxId: "inb-1",
  channel: "zaloPersonal",
} as never

describe("evaluateGroupAutomationTrigger", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.findGroupById.mockResolvedValue({
      id: "grp-1",
      aiTriggerMode: "mention_or_prefix",
      aiTriggerPrefixes: null,
    })
    mocks.findByInboxIdForWorkspace.mockResolvedValue({
      id: "int-1",
      zaloUserId: "owner-1",
      groupAiTriggerMode: "mention_or_prefix",
      groupAiTriggerPrefixes: ["/ai", "/bot", "!bot"],
    })
  })

  it("allows DM conversations unconditionally", async () => {
    const res = await evaluateGroupAutomationTrigger({
      conversation: dmConversation,
      contactInbox,
      triggerMessage: {
        senderType: "contact",
        text: "hello",
        contentAttributes: null,
      } as never,
    })
    expect(res).toEqual({ allowed: true, normalizedText: "hello" })
  })

  it("blocks regular group chatter without mention or command prefix", async () => {
    const res = await evaluateGroupAutomationTrigger({
      conversation: groupConversation,
      contactInbox,
      triggerMessage: {
        senderType: "contact",
        text: "Chào mọi người nhé",
        contentAttributes: {
          groupSender: { displayName: "Minh" },
        },
      } as never,
    })
    expect(res).toEqual({ allowed: false, normalizedText: null })
  })

  it("allows group messages mentioning the connected Zalo owner uid", async () => {
    const res = await evaluateGroupAutomationTrigger({
      conversation: groupConversation,
      contactInbox,
      triggerMessage: {
        senderType: "contact",
        text: "@Shop ơi check đơn",
        contentAttributes: {
          mentions: [{ uid: "owner-1", pos: 0, len: 5, type: 0 }],
        },
      } as never,
    })
    expect(res).toEqual({
      allowed: true,
      normalizedText: "@Shop ơi check đơn",
    })
  })

  it("allows and strips configured command prefix", async () => {
    const res = await evaluateGroupAutomationTrigger({
      conversation: groupConversation,
      contactInbox,
      triggerMessage: {
        senderType: "contact",
        text: "/bot báo giá gói pro",
        contentAttributes: {},
      } as never,
    })
    expect(res).toEqual({
      allowed: true,
      normalizedText: "báo giá gói pro",
    })
  })

  it("respects group off and all modes", async () => {
    mocks.findGroupById.mockResolvedValueOnce({
      id: "grp-1",
      aiTriggerMode: "off",
      aiTriggerPrefixes: null,
    })
    const offRes = await evaluateGroupAutomationTrigger({
      conversation: groupConversation,
      contactInbox,
      triggerMessage: {
        senderType: "contact",
        text: "/bot hi",
        contentAttributes: {
          mentions: [{ uid: "owner-1", pos: 0, len: 4 }],
        },
      } as never,
    })
    expect(offRes).toEqual({ allowed: false, normalizedText: null })

    mocks.findGroupById.mockResolvedValueOnce({
      id: "grp-1",
      aiTriggerMode: "all",
      aiTriggerPrefixes: null,
    })
    const allRes = await evaluateGroupAutomationTrigger({
      conversation: groupConversation,
      contactInbox,
      triggerMessage: {
        senderType: "contact",
        text: "Bình thường",
        contentAttributes: {},
      } as never,
    })
    expect(allRes).toEqual({ allowed: true, normalizedText: "Bình thường" })
  })

  it("builds quote metadata for group AI replies", () => {
    const attrs = buildGroupReplyAttributes(groupConversation, {
      sourceId: "gm-1",
      text: "/bot giá sao?",
      createdAt: new Date(1_700_000_000_000),
      contentAttributes: {
        groupSender: {
          externalUserId: "u-55",
          displayName: "Lan",
        },
      },
    } as never)

    expect(attrs).toEqual({
      quote: {
        msgId: "gm-1",
        senderId: "u-55",
        senderName: "Lan",
        text: "/bot giá sao?",
        ts: 1_700_000_000_000,
      },
    })
  })
})
