import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  findByInboxAndSource: vi.fn(),
  ensureGroupConversation: vi.fn(),
  findMemberByExternalUser: vi.fn(),
  upsertMember: vi.fn(),
  runAction: vi.fn(),
  cacheGet: vi.fn(),
  cacheSet: vi.fn(),
}))

vi.mock("@chatbotx.io/business", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("@chatbotx.io/business")>()
  return {
    ...original,
    channelGroupService: {
      findByInboxAndSource: mocks.findByInboxAndSource,
      ensureGroupConversation: mocks.ensureGroupConversation,
      findMemberByExternalUser: mocks.findMemberByExternalUser,
      upsertMember: mocks.upsertMember,
    },
  }
})

vi.mock("@chatbotx.io/integration-zalo-personal", async (importOriginal) => {
  const original =
    await importOriginal<
      typeof import("@chatbotx.io/integration-zalo-personal")
    >()
  return {
    ...original,
    integration: {
      ...original.integration,
      runAction: mocks.runAction,
    },
  }
})

vi.mock("@chatbotx.io/redis", async (importOriginal) => {
  const original = await importOriginal<typeof import("@chatbotx.io/redis")>()
  return {
    ...original,
    distributedStore: {
      get: mocks.cacheGet,
      put: mocks.cacheSet,
    },
  }
})

import { resolveZaloPersonalGroupInbound } from "../src/zalo-personal/group-inbound"

const inbox = {
  id: "inb-1",
  workspaceId: "ws-1",
  channel: "zaloPersonal",
} as never

const baseMessage = {
  sourceId: "gm-1",
  messageType: "incoming",
  contentType: "text",
  text: "@Bot kiểm tra giúp",
  contentAttributes: {
    mentions: [{ uid: "owner-1", pos: 0, len: 4, type: 0 }],
    zaloGroupSender: { uid: "u-55", name: "Lan" },
  },
} as never

describe("resolveZaloPersonalGroupInbound", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.cacheGet.mockResolvedValue(null)
    mocks.cacheSet.mockResolvedValue(undefined)
  })

  it("returns handled: false for 1:1 conversations", async () => {
    const res = await resolveZaloPersonalGroupInbound({
      inbox,
      integrationRow: { id: "int-1", auth: {}, groupReceiveMode: "all" },
      contactSourceId: "u-55",
      incomingMessage: baseMessage,
    })
    expect(res).toEqual({ handled: false })
  })

  it("drops group messages when groupReceiveMode is off", async () => {
    const res = await resolveZaloPersonalGroupInbound({
      inbox,
      integrationRow: { id: "int-1", auth: {}, groupReceiveMode: "off" },
      contactSourceId: "group:g-100",
      incomingMessage: baseMessage,
    })
    expect(res).toEqual({ handled: true, drop: true })
  })

  it("drops unlisted groups when groupReceiveMode is allowlist", async () => {
    mocks.findByInboxAndSource.mockResolvedValue({
      id: "grp-1",
      isAllowed: false,
    })

    const res = await resolveZaloPersonalGroupInbound({
      inbox,
      integrationRow: {
        id: "int-1",
        auth: {},
        groupReceiveMode: "allowlist",
      },
      contactSourceId: "group:g-100",
      incomingMessage: baseMessage,
    })
    expect(res).toEqual({ handled: true, drop: true })
  })

  it("resolves group conversation, upserts sender member, and populates groupSender", async () => {
    mocks.runAction.mockResolvedValue({
      group: {
        groupId: "g-100",
        name: "Nhóm CSKH",
        avatar: "https://zalo.me/g.jpg",
        memberCount: 12,
        creatorId: "u-1",
        adminIds: ["u-1"],
        memberIds: ["u-1", "u-55"],
      },
      members: [
        {
          uid: "u-55",
          displayName: "Lan Nguyễn",
          zaloName: "Lan",
          avatar: "https://zalo.me/lan.jpg",
        },
      ],
    })
    mocks.ensureGroupConversation.mockResolvedValue({
      group: { id: "grp-1", name: "Nhóm CSKH" },
      contact: { id: "c-anchor", kind: "group" },
      contactInbox: { id: "ci-anchor", sourceId: "group:g-100" },
      conversation: { id: "conv-1", groupId: "grp-1" },
    })
    mocks.findMemberByExternalUser.mockResolvedValue(null)
    mocks.upsertMember.mockResolvedValue({
      id: "mem-55",
      externalUserId: "u-55",
      displayName: "Lan Nguyễn",
      avatar: "https://zalo.me/lan.jpg",
      linkedContactId: "c-dm-55",
    })

    const res = await resolveZaloPersonalGroupInbound({
      inbox,
      integrationRow: { id: "int-1", auth: {}, groupReceiveMode: "all" },
      contactSourceId: "group:g-100",
      incomingMessage: baseMessage,
    })

    expect(res).toMatchObject({
      handled: true,
      drop: false,
      detected: {
        conversation: { id: "conv-1", groupId: "grp-1" },
        isNewContact: false,
      },
    })
    if (res.handled && !res.drop) {
      expect(res.incomingMessage?.contentAttributes).toMatchObject({
        mentions: [{ uid: "owner-1", pos: 0, len: 4, type: 0 }],
        groupSender: {
          memberId: "mem-55",
          externalUserId: "u-55",
          displayName: "Lan Nguyễn",
          avatar: "https://zalo.me/lan.jpg",
          linkedContactId: "c-dm-55",
        },
      })
    }
  })
})
