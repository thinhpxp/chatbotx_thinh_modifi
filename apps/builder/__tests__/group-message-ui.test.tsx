import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, describe, expect, test, vi } from "vitest"
import type { ListConversationItemResource } from "@/features/conversations/schema/resource"
import {
  buildGroupMentionsFromText,
  extractActiveMentionQuery,
} from "@/features/messages/components/group-mention-popover"

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, params?: Record<string, unknown>) =>
    params ? `${key}:${JSON.stringify(params)}` : key,
  useFormatter: () => ({
    dateTime: (at: Date) => at.toISOString(),
    list: (items: string[]) => items.join(", "),
  }),
  useLocale: () => "en",
}))
vi.mock("@/features/response-sla/provider/response-sla-hook", () => ({
  useResponseSlaEnabled: () => false,
}))
vi.mock("@/features/translation/hooks/use-translation-settings", () => ({
  useTranslationSettings: () => ({ data: undefined }),
  useInvalidateTranslation: () => vi.fn(),
}))
vi.mock("@/features/conversations/hooks/use-mark-conversation-read", () => ({
  useMarkConversationRead: () => vi.fn(),
}))
vi.mock("@/features/tenant/tenant-settings-provider", () => ({
  useTenantSettings: () => ({ name: "AhaChat" }),
}))
vi.mock("@/features/contacts/utils", () => ({
  useAvatarUrl: () => undefined,
}))
vi.mock("@/lib/auth/avatar", () => ({
  useUserAvatarUrl: () => undefined,
}))
vi.mock("@/features/chat/store/chat-store-provider", () => ({
  useChatStore: (selector: (state: Record<string, unknown>) => unknown) =>
    selector({
      activeConversationId: null,
      clearManuallyUnread: vi.fn(),
    }),
}))
vi.mock(
  "@/features/workspaces/provider/workspace-display-settings-provider",
  () => ({
    useTimeDisplayFormat: () => ({
      formatClock: () => "10:00",
      formatDateTime: () => "2026-01-01 10:00",
    }),
  }),
)
vi.mock("@/features/media-library/components/media-library-trigger", () => ({
  MediaLibraryTrigger: () => null,
}))
vi.mock("@/features/messages/components/whatsapp-call-card", () => ({
  WhatsappCallCard: () => null,
}))
vi.mock("@/lib/orpc/query", () => ({
  orpc: {},
}))
vi.mock("@/features/conversations/utils/ad-badge", () => ({
  selectAdBadge: () => null,
  selectGoogleAdsBadge: () => null,
  adBadgeLabelKey: () => "fields.adReferral.ads",
  googleAdsBadgeLabelKey: () => "fields.adReferral.googleAds",
}))
vi.mock(
  "@/features/integration-whatsapp/calling/voip/whatsapp-voip-call-context",
  () => ({
    useOptionalWhatsappVoipCallContext: () => null,
  }),
)
vi.mock(
  "@/features/conversations/queries/resolve-last-message-preview",
  () => ({
    resolveLastMessagePreview: (m: { text?: string | null } | undefined) =>
      m?.text ?? "",
    resolveCallPreviewKind: () => undefined,
  }),
)
vi.mock(
  "@/features/translation/components/outgoing-translation-status",
  () => ({
    OutgoingTranslationStatus: () => null,
    useOutgoingTranslationStatus: () => null,
  }),
)

import ConversationItem from "@/features/conversations/conversation-item"
import { MessageItem } from "@/features/messages/components/message-item"

let container: HTMLDivElement | null = null
let root: Root | null = null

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

describe("group mention composer helpers", () => {
  test("extracts @mention query before caret only at start or whitespace boundary", () => {
    expect(extractActiveMentionQuery("@Minh", 5)).toEqual({
      atIndex: 0,
      query: "Minh",
    })
    expect(extractActiveMentionQuery("Chào @La", 8)).toEqual({
      atIndex: 5,
      query: "La",
    })
    expect(extractActiveMentionQuery("test@example.com", 16)).toBeNull()
  })

  test("computes UTF-16 mention offsets and drops edited/removed mentions", () => {
    const tracked = [
      { uid: "u-1", displayName: "Minh 😊", label: "@Minh 😊" },
      { uid: "u-2", displayName: "Lan", label: "@Lan" },
    ]
    const mentions = buildGroupMentionsFromText("Chào @Minh 😊 nhé", tracked)
    expect(mentions).toEqual([
      {
        uid: "u-1",
        pos: 5,
        len: "@Minh 😊".length,
        type: 0,
      },
    ])
  })
})

describe("Group UI rendering in ConversationItem & MessageItem", () => {
  test("renders group name, group badge, and sender-prefixed preview on ConversationItem", async () => {
    container = document.createElement("div")
    document.body.appendChild(container)
    root = createRoot(container)

    const conversation = {
      id: "conv-1",
      workspaceId: "ws-1",
      contactId: "c-anchor",
      groupId: "grp-1",
      sourceId: "group:g-zalo-1",
      status: "open",
      botEnabled: true,
      followed: false,
      lastActivityAt: new Date(),
      assignedUserId: null,
      assignedInboxTeamId: null,
      recentParticipants: [],
      contactInboxes: [],
      contact: {
        id: "c-anchor",
        workspaceId: "ws-1",
        firstName: "Fallback",
        lastName: null,
        avatar: null,
        email: null,
        phoneNumber: null,
        tagCount: 0,
        tagPreview: [],
      },
      assignedUser: null,
      assignedInboxTeam: null,
      group: {
        id: "grp-1",
        sourceId: "g-zalo-1",
        name: "VIP Support Group",
        avatar: null,
        memberCount: 12,
        aiTriggerMode: "mention_or_prefix",
        aiTriggerPrefixes: null,
        isAllowed: true,
      },
      messages: [
        {
          id: "m-1",
          conversationId: "conv-1",
          workspaceId: "ws-1",
          contactInboxId: "ci-1",
          messageType: "incoming",
          contentType: "text",
          type: "message",
          senderType: "contact",
          text: "Xin giá ạ",
          contentAttributes: {
            groupSender: { displayName: "Minh" },
          },
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ],
    } as unknown as ListConversationItemResource

    await act(() => {
      root?.render(
        <ConversationItem
          assigneeOptionNameByValue={new Map()}
          canViewEmailAndPhone={true}
          conversation={conversation}
          onSelect={vi.fn()}
        />,
      )
    })

    expect(container.textContent).toContain("VIP Support Group")
    expect(container.textContent).toContain("channelGroups.groupBadge")
    expect(container.textContent).toContain("Minh: Xin giá ạ")
  })

  test("renders member sender name, quote preview, mention highlight, and group_event row in MessageItem", async () => {
    container = document.createElement("div")
    document.body.appendChild(container)
    root = createRoot(container)

    await act(() => {
      root?.render(
        <>
          <MessageItem
            message={
              {
                id: "m-1",
                conversationId: "conv-1",
                workspaceId: "ws-1",
                contactInboxId: "ci-1",
                messageType: "incoming",
                contentType: "text",
                type: "message",
                senderType: "contact",
                senderId: null,
                sourceId: "zm-1",
                text: "Chào @Lan check đơn nhé",
                attachments: [],
                contentAttributes: {
                  groupSender: {
                    externalUserId: "u-1",
                    displayName: "Minh Anh",
                    avatar: "https://example.com/minh.png",
                  },
                  quote: {
                    msgId: "zm-0",
                    senderName: "Lan",
                    text: "Cho xin mã đơn",
                  },
                  mentions: [{ uid: "u-2", pos: 5, len: 4 }],
                },
                attributes: null,
                deletedAt: null,
                sendError: null,
                createdAt: new Date(),
                updatedAt: new Date(),
              } as never
            }
          />
          <MessageItem
            message={
              {
                id: "m-2",
                conversationId: "conv-1",
                workspaceId: "ws-1",
                contactInboxId: "ci-1",
                messageType: "system",
                contentType: "text",
                type: "message",
                senderType: "bot",
                senderId: null,
                sourceId: null,
                text: "Minh Anh joined",
                attachments: [],
                contentAttributes: {
                  type: "group_event",
                  eventType: "join",
                  actorNames: ["Minh Anh"],
                },
                attributes: null,
                deletedAt: null,
                sendError: null,
                createdAt: new Date(),
                updatedAt: new Date(),
              } as never
            }
          />
        </>,
      )
    })

    expect(container.textContent).toContain("Minh Anh")
    expect(container.textContent).toContain("Lan")
    expect(container.textContent).toContain("Cho xin mã đơn")
    expect(container.textContent).toContain("@Lan")
    expect(container.textContent).toContain(
      'groupEvents.join:{"actors":"Minh Anh"}',
    )
  })
})
