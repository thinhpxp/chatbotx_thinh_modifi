import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  groupData: {
    id: "grp-1",
    inboxId: "inb-1",
    channel: "zaloPersonal",
    sourceId: "g-zalo-1",
    name: "Đơn hàng VIP",
    avatar: null,
    memberCount: 2,
    aiTriggerMode: "mention_or_prefix" as const,
    aiTriggerPrefixes: ["/bot"],
    isAllowed: true,
    lastSyncedAt: null,
    metadata: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  },
  membersData: {
    members: [
      {
        id: "mem-1",
        groupId: "grp-1",
        externalUserId: "u-owner",
        displayName: "Lan Chủ Nhóm",
        zaloName: "Lan",
        avatar: null,
        role: "owner" as const,
        linkedContactId: "c-100",
        lastSeenAt: new Date(),
        leftAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        id: "mem-2",
        groupId: "grp-1",
        externalUserId: "u-member",
        displayName: "Hùng Khách",
        zaloName: null,
        avatar: null,
        role: "member" as const,
        linkedContactId: null,
        lastSeenAt: new Date(),
        leftAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ],
    total: 2,
  },
  mutateUpdateGroup: vi.fn(),
  mutateSyncMembers: vi.fn(),
  mutatePromoteMember: vi.fn(),
  mutateUpdateZaloSettings: vi.fn(),
  invalidateQueries: vi.fn(),
  updateConversation: vi.fn(),
}))

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, params?: Record<string, unknown>) =>
    params ? `${key}:${JSON.stringify(params)}` : key,
}))
vi.mock("@/features/chat/store/chat-store-provider", () => ({
  useChatStore: (selector: (s: Record<string, unknown>) => unknown) =>
    selector({
      updateConversation: mocks.updateConversation,
    }),
}))
vi.mock(
  "@/features/integration-zalo-personal/components/use-invalidate-zalo-personal",
  () => ({
    useInvalidateZaloPersonal: () => vi.fn(),
  }),
)
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: mocks.invalidateQueries }),
  useQuery: (opts: { queryKey: unknown[] }) => {
    const keyStr = JSON.stringify(opts.queryKey)
    if (keyStr.includes("listMembers")) {
      return { data: mocks.membersData, isLoading: false }
    }
    if (keyStr.includes("list")) {
      return { data: { data: [mocks.groupData] }, isLoading: false }
    }
    return { data: mocks.groupData, isLoading: false }
  },
  useMutation: (opts: { key?: string; actionName?: string }) => {
    if (opts.actionName === "promoteMember") {
      return {
        mutate: mocks.mutatePromoteMember,
        isPending: false,
        variables: undefined,
      }
    }
    if (opts.actionName === "syncMembers") {
      return { mutate: mocks.mutateSyncMembers, isPending: false }
    }
    if (opts.actionName === "updateGroupSettings") {
      return { mutate: mocks.mutateUpdateZaloSettings, isPending: false }
    }
    return { mutate: mocks.mutateUpdateGroup, isPending: false }
  },
}))
vi.mock("@/lib/orpc/query", () => ({
  orpc: {
    channelGroupsAPI: {
      get: {
        queryOptions: (o: unknown) => ({
          queryKey: ["channelGroups", "get", o],
        }),
        key: () => ["channelGroups", "get"],
      },
      list: {
        queryOptions: (o: unknown) => ({
          queryKey: ["channelGroups", "list", o],
        }),
        key: () => ["channelGroups", "list"],
      },
      listMembers: {
        queryOptions: (o: unknown) => ({
          queryKey: ["channelGroups", "listMembers", o],
        }),
        key: () => ["channelGroups", "listMembers"],
      },
      update: {
        mutationOptions: () => ({ actionName: "updateGroup" }),
      },
      syncMembers: {
        mutationOptions: () => ({ actionName: "syncMembers" }),
      },
      promoteMember: {
        mutationOptions: () => ({ actionName: "promoteMember" }),
      },
    },
    zaloPersonalAPI: {
      updateGroupSettings: {
        mutationOptions: () => ({ actionName: "updateGroupSettings" }),
      },
      syncLiveGroups: {
        mutationOptions: () => ({ actionName: "syncLiveGroups" }),
      },
    },
  },
}))

import { ChannelGroupInboxPanel } from "@/features/channel-groups/components/channel-group-inbox-panel"
import { ZaloGroupSettingsDialog } from "@/features/integration-zalo-personal/components/zalo-group-settings-dialog"

let container: HTMLDivElement | null = null
let root: Root | null = null

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(async () => {
  if (root) {
    await act(() => {
      root?.unmount()
    })
    root = null
  }
  container?.remove()
  container = null
})

describe("ChannelGroupInboxPanel & ZaloGroupSettingsDialog", () => {
  test("renders group members, CRM link for linked members, and Save as contact action", async () => {
    container = document.createElement("div")
    document.body.appendChild(container)
    root = createRoot(container)

    await act(() => {
      root?.render(
        <ChannelGroupInboxPanel
          conversation={
            {
              id: "conv-1",
              workspaceId: "ws-1",
              groupId: "grp-1",
              group: mocks.groupData,
            } as never
          }
          workspaceId="ws-1"
        />,
      )
    })

    expect(container.textContent).toContain("Đơn hàng VIP")
    expect(container.textContent).toContain("Lan Chủ Nhóm")
    expect(container.textContent).toContain("Hùng Khách")

    const crmLink = container.querySelector(
      'a[href="/space/ws-1/contacts?contactId=c-100"]',
    )
    expect(crmLink).not.toBeNull()

    const saveButtons = Array.from(container.querySelectorAll("button")).filter(
      (btn) => btn.textContent?.includes("saveAsContact"),
    )
    expect(saveButtons).toHaveLength(1)

    await act(() => {
      saveButtons[0]?.click()
    })
    expect(mocks.mutatePromoteMember).toHaveBeenCalledWith({
      workspaceId: "ws-1",
      id: "grp-1",
      memberId: "mem-2",
    })
  })

  test("renders ZaloGroupSettingsDialog and saves receiveMode/aiMode/prefixes", async () => {
    container = document.createElement("div")
    document.body.appendChild(container)
    root = createRoot(container)

    await act(() => {
      root?.render(
        <ZaloGroupSettingsDialog
          account={{
            id: "int-1",
            inboxId: "inb-1",
            zaloUserId: "me-1",
            name: "Shop Zalo",
            avatar: null,
            phoneNumber: null,
            status: "connected",
            lastError: null,
            proxy: null,
            lastConnectedAt: null,
            createdAt: new Date(),
            groupReceiveMode: "all",
            groupAiTriggerMode: "mention_or_prefix",
            groupAiTriggerPrefixes: ["/ai", "/bot"],
          }}
          onOpenChange={vi.fn()}
          open={true}
          workspaceId="ws-1"
        />,
      )
    })

    expect(document.body.textContent).toContain("Shop Zalo")
    expect(document.body.textContent).toContain("Đơn hàng VIP")

    const saveBtn = Array.from(document.body.querySelectorAll("button")).find(
      (btn) => btn.textContent?.includes("saveSettings"),
    )
    expect(saveBtn).toBeDefined()
    await act(() => {
      saveBtn?.click()
    })

    expect(mocks.mutateUpdateZaloSettings).toHaveBeenCalledWith({
      workspaceId: "ws-1",
      id: "int-1",
      groupReceiveMode: "all",
      groupAiTriggerMode: "mention_or_prefix",
      groupAiTriggerPrefixes: ["/ai", "/bot"],
    })
  })
})
