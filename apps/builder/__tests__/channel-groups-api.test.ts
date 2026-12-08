// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  listGroups: vi.fn(),
  findById: vi.fn(),
  updateGroupSettings: vi.fn(),
  upsertMember: vi.fn(),
  listMembers: vi.fn(),
  markMembersLeft: vi.fn(),
  promoteMemberToContact: vi.fn(),
  findByInboxIdForWorkspace: vi.fn(),
  findActiveById: vi.fn(),
  zaloRunAction: vi.fn(),
  createOutgoing: vi.fn(),
  assertManualSendWindowOpen: vi.fn(),
  findByIdWithUrls: vi.fn(),
  findForContact: vi.fn(),
}))

vi.mock("@chatbotx.io/business", () => ({
  channelGroupService: {
    listGroups: mocks.listGroups,
    findById: mocks.findById,
    updateGroupSettings: mocks.updateGroupSettings,
    upsertMember: mocks.upsertMember,
    listMembers: mocks.listMembers,
    markMembersLeft: mocks.markMembersLeft,
    promoteMemberToContact: mocks.promoteMemberToContact,
  },
  integrationZaloPersonalService: {
    findByInboxIdForWorkspace: mocks.findByInboxIdForWorkspace,
    findActiveById: mocks.findActiveById,
  },
  messageService: {
    createOutgoing: mocks.createOutgoing,
    assertManualSendWindowOpen: mocks.assertManualSendWindowOpen,
    findByIdWithUrls: mocks.findByIdWithUrls,
    findForContact: mocks.findForContact,
  },
  coexistService: {},
  customDomainService: {
    listActiveDomains: vi.fn().mockResolvedValue([]),
  },
  workspaceService: {},
  zaloPersonalQrSessionStore: {},
}))
vi.mock("@chatbotx.io/business/audit", () => ({
  auditService: { record: vi.fn() },
}))
vi.mock("@/integration", () => ({
  integrations: {
    zaloPersonal: {
      runAction: mocks.zaloRunAction,
    },
  },
}))
vi.mock("@/lib/log", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}))

import {
  promoteWorkspaceChannelGroupMember,
  syncWorkspaceChannelGroupMembers,
  updateWorkspaceChannelGroup,
} from "@/features/channel-groups/lib/manage-channel-groups"
import { buildConversationWhere } from "@/features/conversations/queries/build-conversation-where"
import { sendOutgoing } from "@/features/translation/lib/send-outgoing"

describe("channelGroups API helpers", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("updates group allowlist and AI trigger settings", async () => {
    mocks.updateGroupSettings.mockResolvedValue({
      id: "grp-1",
      isAllowed: false,
      aiTriggerMode: "all",
    })

    const res = await updateWorkspaceChannelGroup({
      workspaceId: "ws-1",
      id: "grp-1",
      isAllowed: false,
      aiTriggerMode: "all",
    })

    expect(mocks.updateGroupSettings).toHaveBeenCalledWith({
      workspaceId: "ws-1",
      groupId: "grp-1",
      isAllowed: false,
      aiTriggerMode: "all",
      aiTriggerPrefixes: undefined,
    })
    expect(res).toMatchObject({ id: "grp-1", isAllowed: false })
  })

  it("syncs group metadata and members from Zalo and marks missing members as left", async () => {
    mocks.findById.mockResolvedValue({
      id: "grp-1",
      workspaceId: "ws-1",
      inboxId: "inb-1",
      channel: "zaloPersonal",
      sourceId: "g-zalo-1",
      name: "Old Name",
      avatar: null,
      metadata: {},
    })
    mocks.findByInboxIdForWorkspace.mockResolvedValue({
      id: "int-1",
      auth: { authType: "custom", zaloUserId: "me-1", session: {} },
    })
    mocks.zaloRunAction.mockResolvedValue({
      group: {
        groupId: "g-zalo-1",
        name: "VIP Support",
        avatar: "https://avatar/group.png",
        memberCount: 2,
        creatorId: "u-owner",
        adminIds: ["u-admin"],
        memberIds: ["u-owner", "u-admin"],
      },
      members: [
        {
          uid: "u-owner",
          displayName: "Owner",
          zaloName: "OwnerZ",
          avatar: null,
        },
        {
          uid: "u-admin",
          displayName: "Admin",
          zaloName: null,
          avatar: "https://avatar/a.png",
        },
      ],
    })
    mocks.updateGroupSettings.mockResolvedValue({
      id: "grp-1",
      name: "VIP Support",
      memberCount: 2,
    })
    mocks.listMembers.mockResolvedValue({
      members: [
        { externalUserId: "u-owner" },
        { externalUserId: "u-admin" },
        { externalUserId: "u-left" },
      ],
      total: 3,
    })

    const result = await syncWorkspaceChannelGroupMembers({
      workspaceId: "ws-1",
      groupId: "grp-1",
    })

    expect(result.syncedMembers).toBe(2)
    expect(mocks.upsertMember).toHaveBeenCalledWith(
      expect.objectContaining({
        groupId: "grp-1",
        externalUserId: "u-owner",
        role: "owner",
      }),
    )
    expect(mocks.upsertMember).toHaveBeenCalledWith(
      expect.objectContaining({
        groupId: "grp-1",
        externalUserId: "u-admin",
        role: "admin",
      }),
    )
    expect(mocks.markMembersLeft).toHaveBeenCalledWith(
      expect.objectContaining({
        groupId: "grp-1",
        externalUserIds: ["u-left"],
      }),
    )
  })

  it("verifies group membership before promoting a member to CRM contact", async () => {
    mocks.listMembers.mockResolvedValue({
      members: [{ id: "mem-1", groupId: "grp-1" }],
      total: 1,
    })
    mocks.promoteMemberToContact.mockResolvedValue({
      contactId: "c-9",
      memberId: "mem-1",
      isNew: true,
    })

    const res = await promoteWorkspaceChannelGroupMember({
      workspaceId: "ws-1",
      groupId: "grp-1",
      memberId: "mem-1",
    })
    expect(res).toEqual({ contactId: "c-9", memberId: "mem-1", isNew: true })

    mocks.listMembers.mockResolvedValue({ members: [], total: 0 })
    await expect(
      promoteWorkspaceChannelGroupMember({
        workspaceId: "ws-1",
        groupId: "grp-1",
        memberId: "mem-missing",
      }),
    ).rejects.toThrow("Group member not found in this group")
  })
})

describe("buildConversationWhere kind filter", () => {
  it("filters DM and group conversations cleanly", () => {
    const dmWhere = buildConversationWhere("ws-1", { kind: "dm" }, null)
    expect(dmWhere.groupId).toEqual({ isNull: true })

    const groupWhere = buildConversationWhere("ws-1", { kind: "group" }, null)
    expect(groupWhere.groupId).toEqual({ isNotNull: true })

    const allWhere = buildConversationWhere("ws-1", { kind: "all" }, null)
    expect(allWhere.groupId).toBeUndefined()
  })
})

describe("sendOutgoing group mentions & quote resolution", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.assertManualSendWindowOpen.mockResolvedValue(undefined)
    mocks.createOutgoing.mockResolvedValue({ id: "out-1" })
  })

  it("populates contentAttributes.mentions and quote from referenced message", async () => {
    mocks.findForContact.mockResolvedValue({
      id: "msg-quoted",
      conversationId: "conv-1",
      sourceId: "zalo-msg-100",
      text: "Hello shop",
      createdAt: new Date(1_700_000_000_000),
      contentAttributes: {
        groupSender: {
          externalUserId: "u-55",
          displayName: "Minh",
        },
      },
    })

    await sendOutgoing({
      workspaceId: "ws-1",
      conversation: { id: "conv-1", workspaceId: "ws-1" } as never,
      contactInbox: { id: "ci-1", channel: "zaloPersonal" } as never,
      sendFrom: "inbox",
      input: {
        text: "@Minh ok bạn",
        mentions: [{ uid: "u-55", pos: 0, len: 5, type: 0 }],
        quoteMessageId: "msg-quoted",
      },
    })

    expect(mocks.createOutgoing).toHaveBeenCalledWith(
      expect.objectContaining({
        input: expect.objectContaining({
          text: "@Minh ok bạn",
          contentAttributes: {
            mentions: [{ uid: "u-55", pos: 0, len: 5, type: 0 }],
            quote: {
              msgId: "zalo-msg-100",
              senderId: "u-55",
              senderName: "Minh",
              text: "Hello shop",
              ts: 1_700_000_000_000,
            },
          },
        }),
      }),
    )
  })
})
