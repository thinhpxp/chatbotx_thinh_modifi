import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  upsertGroup: vi.fn(),
  findOrCreateGroupConversation: vi.fn(),
  upsertMember: vi.fn(),
  findMemberById: vi.fn(),
  findById: vi.fn(),
  setMemberLinkedContact: vi.fn(),
  linkContactToMatchingMembers: vi.fn(),
  findLatestBySource: vi.fn(),
  findOrCreateContact: vi.fn(),
}))

vi.mock("@chatbotx.io/database/client", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("@chatbotx.io/database/client")>()
  return {
    ...original,
    db: {
      transaction: async <T>(fn: (tx: unknown) => Promise<T>) => await fn({}),
    },
  }
})

vi.mock("@chatbotx.io/database/repositories", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("@chatbotx.io/database/repositories")>()
  return {
    ...original,
    channelGroupRepository: {
      upsertGroup: mocks.upsertGroup,
      findOrCreateGroupConversation: mocks.findOrCreateGroupConversation,
      upsertMember: mocks.upsertMember,
      findMemberById: mocks.findMemberById,
      findById: mocks.findById,
      setMemberLinkedContact: mocks.setMemberLinkedContact,
      linkContactToMatchingMembers: mocks.linkContactToMatchingMembers,
    },
  }
})

vi.mock("../src/contact-inbox/service", () => ({
  contactInboxService: {
    findLatestBySource: mocks.findLatestBySource,
  },
}))

vi.mock("../src/integration-zalo-personal/service", () => ({
  integrationZaloPersonalService: {
    findOrCreateContact: mocks.findOrCreateContact,
  },
}))

import { channelGroupService } from "../src/channel-group/service"

describe("channelGroupService", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("ensures group record and anchor conversation together", async () => {
    mocks.upsertGroup.mockResolvedValue({
      id: "grp-1",
      inboxId: "inb-1",
      sourceId: "g-123",
      name: "Nhóm CSKH",
    })
    mocks.findOrCreateGroupConversation.mockResolvedValue({
      contact: { id: "c-anchor", kind: "group" },
      contactInbox: { id: "ci-anchor", sourceId: "group:g-123" },
      conversation: { id: "conv-1", groupId: "grp-1", sourceId: "group:g-123" },
    })

    const result = await channelGroupService.ensureGroupConversation({
      workspaceId: "ws-1",
      inboxId: "inb-1",
      channel: "zaloPersonal",
      groupSourceId: "g-123",
      anchorSourceId: "group:g-123",
      name: "Nhóm CSKH",
    })

    expect(result.group.id).toBe("grp-1")
    expect(result.conversation.groupId).toBe("grp-1")
    expect(mocks.upsertGroup).toHaveBeenCalled()
    expect(mocks.findOrCreateGroupConversation).toHaveBeenCalled()
  })

  it("auto-links linkedContactId when a matching 1:1 ContactInbox exists", async () => {
    mocks.findLatestBySource.mockResolvedValue({
      id: "ci-dm",
      contactId: "c-dm-1",
    })
    mocks.upsertMember.mockResolvedValue({
      id: "mem-1",
      linkedContactId: "c-dm-1",
    })

    const member = await channelGroupService.upsertMember({
      workspaceId: "ws-1",
      inboxId: "inb-1",
      groupId: "grp-1",
      externalUserId: "u-99",
      displayName: "Lan",
    })

    expect(mocks.findLatestBySource).toHaveBeenCalledWith({
      workspaceId: "ws-1",
      inboxId: "inb-1",
      sourceId: "u-99",
    })
    expect(mocks.upsertMember).toHaveBeenCalledWith(
      expect.objectContaining({
        linkedContactId: "c-dm-1",
      }),
      undefined,
    )
    expect(member.linkedContactId).toBe("c-dm-1")
  })

  it("promotes a group member into a CRM contact and binds linkedContactId", async () => {
    mocks.findMemberById.mockResolvedValue({
      id: "mem-1",
      workspaceId: "ws-1",
      groupId: "grp-1",
      externalUserId: "u-99",
      displayName: "Lan",
      linkedContactId: null,
    })
    mocks.findById.mockResolvedValue({
      id: "grp-1",
      workspaceId: "ws-1",
      inboxId: "inb-1",
    })
    mocks.findOrCreateContact.mockResolvedValue({
      contactId: "c-new-1",
      contactInboxId: "ci-new-1",
      isNew: true,
    })
    mocks.setMemberLinkedContact.mockResolvedValue({
      id: "mem-1",
      linkedContactId: "c-new-1",
    })

    const promoted = await channelGroupService.promoteMemberToContact({
      workspaceId: "ws-1",
      memberId: "mem-1",
    })

    expect(promoted).toEqual({
      contactId: "c-new-1",
      memberId: "mem-1",
      isNew: true,
    })
    expect(mocks.setMemberLinkedContact).toHaveBeenCalledWith({
      workspaceId: "ws-1",
      memberId: "mem-1",
      contactId: "c-new-1",
    })
  })
})
