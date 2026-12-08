import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  findByInboxAndSource: vi.fn(),
  ensureGroupConversation: vi.fn(),
  upsertMember: vi.fn(),
  markMembersLeft: vi.fn(),
  updateGroupSettings: vi.fn(),
  createOrUpdateMessage: vi.fn(),
  updateFlowStepState: vi.fn(),
  publishWorkspaceRealtimeEvent: vi.fn(),
}))

vi.mock("@chatbotx.io/business", () => ({
  channelGroupService: {
    findByInboxAndSource: mocks.findByInboxAndSource,
    ensureGroupConversation: mocks.ensureGroupConversation,
    upsertMember: mocks.upsertMember,
    markMembersLeft: mocks.markMembersLeft,
    updateGroupSettings: mocks.updateGroupSettings,
  },
  messageService: {
    createOrUpdate: mocks.createOrUpdateMessage,
  },
  conversationService: {
    updateFlowStepState: mocks.updateFlowStepState,
  },
  publishWorkspaceRealtimeEvent: mocks.publishWorkspaceRealtimeEvent,
}))

import { handleZaloPersonalGroupEvent } from "../src/zalo-personal/group-event"

describe("handleZaloPersonalGroupEvent", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.findByInboxAndSource.mockResolvedValue({
      id: "grp-1",
      workspaceId: "ws-1",
      inboxId: "inb-1",
      sourceId: "g-100",
      name: "Nhóm Cũ",
      avatar: null,
      memberCount: 5,
    })
    mocks.ensureGroupConversation.mockResolvedValue({
      group: { id: "grp-1", name: "Nhóm Mới" },
      contact: { id: "c-anchor" },
      contactInbox: { id: "ci-anchor" },
      conversation: {
        id: "conv-1",
        workspaceId: "ws-1",
        contactId: "c-anchor",
        groupId: "grp-1",
        assignedUserId: null,
        assignedInboxTeamId: null,
      },
    })
    mocks.createOrUpdateMessage.mockResolvedValue({
      message: {
        id: "msg-sys-1",
        conversationId: "conv-1",
        createdAt: new Date("2026-12-08T10:00:00Z"),
      },
      isNew: true,
    })
  })

  it("ignores events for unknown or untracked groups", async () => {
    mocks.findByInboxAndSource.mockResolvedValue(null)

    await handleZaloPersonalGroupEvent({
      workspaceId: "ws-1",
      inboxId: "inb-1",
      integrationId: "int-1",
      zaloUserId: "owner-1",
      event: {
        kind: "groupEvent",
        groupId: "g-unknown",
        eventType: "join",
        updateMembers: [{ uid: "u-2", displayName: "Lan", avatar: null }],
      },
    })

    expect(mocks.upsertMember).not.toHaveBeenCalled()
    expect(mocks.createOrUpdateMessage).not.toHaveBeenCalled()
  })

  it("upserts joined members and records a system activity message", async () => {
    await handleZaloPersonalGroupEvent({
      workspaceId: "ws-1",
      inboxId: "inb-1",
      integrationId: "int-1",
      zaloUserId: "owner-1",
      event: {
        kind: "groupEvent",
        groupId: "g-100",
        eventType: "join",
        actorId: "admin-1",
        ts: 1_733_640_000_000,
        updateMembers: [
          { uid: "u-2", displayName: "Lan", avatar: "https://zalo.me/u2.jpg" },
        ],
      },
    })

    expect(mocks.upsertMember).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: "ws-1",
        inboxId: "inb-1",
        groupId: "grp-1",
        externalUserId: "u-2",
        displayName: "Lan",
        avatar: "https://zalo.me/u2.jpg",
        leftAt: null,
      }),
    )
    expect(mocks.createOrUpdateMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: "conv-1",
        contactInboxId: "ci-anchor",
        senderType: "system",
        messageType: "activity",
        contentAttributes: expect.objectContaining({
          groupEvent: expect.objectContaining({
            type: "join",
            targets: [{ uid: "u-2", name: "Lan" }],
          }),
        }),
      }),
    )
    expect(mocks.publishWorkspaceRealtimeEvent).toHaveBeenCalled()
  })

  it("marks removed/left members as left and updates group name on update event", async () => {
    await handleZaloPersonalGroupEvent({
      workspaceId: "ws-1",
      inboxId: "inb-1",
      integrationId: "int-1",
      zaloUserId: "owner-1",
      event: {
        kind: "groupEvent",
        groupId: "g-100",
        eventType: "remove_member",
        ts: 1_733_640_005_000,
        updateMembers: [{ uid: "u-3", displayName: "Minh", avatar: null }],
      },
    })
    expect(mocks.markMembersLeft).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: "ws-1",
        groupId: "grp-1",
        externalUserIds: ["u-3"],
      }),
    )

    await handleZaloPersonalGroupEvent({
      workspaceId: "ws-1",
      inboxId: "inb-1",
      integrationId: "int-1",
      zaloUserId: "owner-1",
      event: {
        kind: "groupEvent",
        groupId: "g-100",
        eventType: "update",
        groupName: "Nhóm Mới",
        ts: 1_733_640_010_000,
      },
    })
    expect(mocks.ensureGroupConversation).toHaveBeenCalledWith(
      expect.objectContaining({
        groupSourceId: "g-100",
        name: "Nhóm Mới",
      }),
    )
  })
})
