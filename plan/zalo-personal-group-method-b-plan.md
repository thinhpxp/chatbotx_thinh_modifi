# Zalo Personal Group Chat (Phương án B — Multi-Participant) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Triển khai hỗ trợ đầy đủ nhóm chat Zalo Personal (`ThreadType.Group`) theo kiến trúc đa thành viên bền vững (`ChannelGroup` + `ChannelGroupMember`), giữ sạch danh bạ CRM/Broadcast, tự liên kết thành viên sang `Contact` 1:1 khi trùng UID, chỉ kích hoạt AI Agent/Automation khi `@mention` hoặc khớp tiền tố lệnh, và cung cấp UI Inbox đầy đủ (avatar/tên từng thành viên, `@mention`, `quote`, panel danh sách thành viên, cài đặt nhóm) cùng Public API/CLI/MCP tương ứng.

**Architecture:** Nâng cấp `zca-js` từ `2.2.0` lên `2.4.0` (giữ patch `raw_frame` cho `phone-sync`). Tầng dữ liệu tách bảng `ChannelGroup` và `ChannelGroupMember` riêng, neo mỗi nhóm vào 1 `Conversation` (`groupId` + `sourceId = "group:<groupId>"`) với `Contact.kind = "group"` được loại trừ khỏi CRM/Broadcast/MAC, còn thông tin người gửi/mentions/quote của từng tin nhắn lưu trong `Message.contentAttributes` mà không thay đổi cột `NOT NULL` trên hypertable `Message`.

**Tech Stack:** TypeScript 5, Drizzle ORM + PostgreSQL, pnpm + Turborepo, `zca-js` `2.4.0`, BullMQ (`apps/worker`), oRPC + OpenAPI + Next.js 16 + React 19 + TanStack Query (`apps/builder`), Vitest + Ultracite.

**Spec:** [zalo-personal-group-method-b-design.md](file:///home/thinhpxp/Documents/chatbotx/plan/zalo-personal-group-method-b-design.md)

## Global Constraints

- **Agent-first (Invariant 23):** Mọi tính năng mới đều thêm public oRPC procedure tại `features/*/api/public.ts` trước khi xây UI; UI và Public API gọi cùng service ở `packages/business`. Sau cùng chạy quy trình `cli-mcp-docs`.
- **Data access (Invariant 9):** `apps/*` và `integrations/*` tuyệt đối không import `db` trực tiếp; chuỗi gọi bắt buộc là `action | API handler → service → repository → DB`.
- **Migrations safety:** Tuyệt đối **không tự động chạy `db:migrate`**. Chỉ sinh migration bằng `make:migration`, kiểm tra SQL và chạy `pnpm --filter @chatbotx.io/database test`; chờ user duyệt trước khi apply.
- **Database relations & Purge (Invariants 2 & 24):** Mọi bảng mới đều phải import và spread vào `packages/database/src/relations/index.ts`; mọi FK mới đều có leading index (nullable `SET NULL` FK dùng partial index `WHERE col IS NOT NULL`); `ChannelGroupMember` và `ChannelGroup` phải đăng ký vào `HEAVY_WORKSPACE_TABLES` theo thứ tự con-trước-cha.
- **No dynamic `import()`:** Áp dụng cho `packages/*`, `integrations/*`, `apps/worker`, `apps/cli`, `apps/mcp-server` (`.agents/rules/no-dynamic-import.md`).
- **Node-only separation (Invariant 25):** Không kéo module Node-only vào graph router mà Edge instrumentation trace (`edge-instrumentation-graph.test.ts`).
- **i18n (Invariant 7):** Mọi chuỗi hiển thị trên UI phải dùng `useTranslations()`, khai báo tại `apps/builder/messages/en.json` và `vi.json` (đồng bộ theo quy ước repo).
- **Structured logging (Invariant 20):** Code server log qua pino logger (`{ err: error }`), không dùng `console`.
- **Typecheck & Test discipline:** Không chạy `pnpm turbo check-types` trần; luôn dùng `pnpm check-types` (`--concurrency=2`) hoặc lọc workspace cụ thể, và luôn chạy `pnpm lint` trước khi kết thúc từng phase lớn.

---

## Tổng quan Các Giai đoạn (Phases)

| Phase | Nội dung chính | Package / App |
|---|---|---|
| **1** | Nâng cấp `zca-js` lên `2.4.0` + patch `raw_frame` + mở rộng runtime & handlers cho Group | `patches/`, `integrations/zalo-personal` |
| **2** | Schema DB (`ChannelGroup`, `ChannelGroupMember`, `Contact.kind`, `Conversation.groupId`, `IntegrationZaloPersonal` group settings), relations, workspace purge & migration | `packages/database` |
| **3** | Cô lập CRM/Broadcast/Filter/MAC & xây dựng `ChannelGroupService` + cập nhật `IntegrationZaloPersonalService` | `packages/database`, `packages/business`, `packages/analytics` |
| **4** | Worker Listener `group_event`, `received-message` cho Group, lọc AI `@mention`/tiền tố & format lịch sử nhóm | `packages/worker-config`, `apps/worker`, `packages/ai` |
| **5** | Public & Private oRPC APIs (`channelGroups.*`, `zaloPersonal.*`, `messages.send` mention/quote), CLI/MCP check | `apps/builder` (`api`, `actions`, `routers`) |
| **6** | Giao diện Builder Inbox (avatar/tên thành viên, `@mention` composer, `quote`, panel thành viên, filter nhóm, cài đặt kênh) & i18n | `apps/builder` (`features/*`, `messages/*`) |
| **7** | Verification toàn repo (`lint`, `check-types`, `test`, `cli-mcp-docs`) | Toàn repo |

---

## Phase 1: Nâng cấp `zca-js 2.4.0` & Integration `@chatbotx.io/integration-zalo-personal`

### Task 1: Nâng cấp `zca-js` từ `2.2.0` lên `2.4.0` và port patch `raw_frame`

**Files:**
- Modify: `pnpm-workspace.yaml` (catalog entry `zca-js`)
- Modify: `package.json` (`pnpm.patchedDependencies`)
- Create: `patches/zca-js@2.4.0.patch`
- Remove: `patches/zca-js@2.2.0.patch` (sau khi patch 2.4.0 hoạt động)
- Verify: `integrations/zalo-personal/__tests__/`

**Interfaces:**
- Consumes: `patches/zca-js@2.2.0.patch` (event `"raw_frame"` emit `{ version, cmd, subCmd, parsed, decode }`)
- Produces: `zca-js@2.4.0` cài đặt qua pnpm catalog với `"raw_frame"` vẫn hoạt động cho `phone-sync` và thêm `getCloudMessage`, `GroupEvent`, `sendTypingEvent(..., ThreadType.Group)`, `TMention`, `TQuote`.

- [ ] **Step 1: Tạo patch cho `zca-js@2.4.0` và cập nhật catalog**

Cập nhật `pnpm-workspace.yaml` (`zca-js: 2.4.0`), tạm bỏ patchedDependencies cũ trong `package.json`, chạy `CI=true pnpm install --no-frozen-lockfile`, rồi dùng `pnpm patch zca-js@2.4.0` thêm block `this.emit("raw_frame", ...)` tương ứng vào `dist/apis/listen.js` và `dist/cjs/apis/listen.cjs`, commit patch bằng `pnpm patch-commit`.

- [ ] **Step 2: Chạy lại toàn bộ test hiện có của `integrations/zalo-personal` và `phone-sync`**

Run:
```bash
pnpm --filter @chatbotx.io/integration-zalo-personal test
pnpm --filter @chatbotx.io/integration-zalo-personal check-types
```
Expected: Mọi test hiện tại (kể cả `phone-sync.test.ts` dùng `raw_frame`) PASS.

- [ ] **Step 3: Commit**
```bash
git add pnpm-workspace.yaml package.json pnpm-lock.yaml patches/
git commit -m "chore(zalo-personal): upgrade zca-js to 2.4.0 with raw_frame patch"
```

---

### Task 2: Mở rộng Schema Payload, Runtime Parser (`ThreadType.Group`, `mentions`, `quote`) & Listener `group_event`

**Files:**
- Modify: `integrations/zalo-personal/src/schema.ts`
- Modify: `integrations/zalo-personal/src/runtime/payload.ts`
- Modify: `integrations/zalo-personal/src/runtime/listener.ts`
- Modify: `integrations/zalo-personal/src/runtime/index.ts`
- Test: `integrations/zalo-personal/__tests__/helpers.test.ts`

**Interfaces:**
- Consumes: `zca-js` `ThreadType`, `GroupMessage`, `UserMessage`, `GroupEvent`, `TMention`, `TQuote`
- Produces:
  - `ZaloPersonalMessagePayload` có thêm `threadType: "user" | "group"`, `senderId: string`, `mentions?: ZaloMentionPayload[]`, `quote?: ZaloQuotePayload | null`
  - `ZaloPersonalGroupEventPayload` và callback `onGroupEvent?: (event: ZaloPersonalGroupEventPayload) => void` trên `startZaloPersonalListener`

- [ ] **Step 1: Viết unit test (RED) cho `toZaloPersonalPayload` với `ThreadType.Group` & `toZaloPersonalGroupEventPayload`**

Trong `integrations/zalo-personal/__tests__/helpers.test.ts`, thay expectation cũ `"drops group messages"` thành test verify `GroupMessage`:
```ts
it("parses group messages with group threadId, senderId, mentions, and quote", () => {
  const payload = toZaloPersonalPayload(
    groupMessage({
      threadId: "group-100",
      data: {
        uidFrom: "user-200",
        idTo: "group-100",
        dName: "Nguyen A",
        msgId: "m-1",
        msgType: "webchat",
        content: "@Bot hỗ trợ giúp",
        ts: "1733640000000",
        mentions: [{ uid: "owner", pos: 0, len: 4, type: 0 }],
        quote: {
          ownerId: "user-300",
          globalMsgId: 999,
          cliMsgId: 888,
          fromD: "Tran B",
          msg: "Câu hỏi cũ",
          cliMsgType: 1,
          ts: 1733639900000,
          attach: "",
          ttl: 0,
        },
      },
    }),
    "owner",
  )

  expect(payload).toMatchObject({
    kind: "message",
    threadType: "group",
    threadId: "group-100",
    senderId: "user-200",
    senderName: "Nguyen A",
    fromSelf: false,
    mentions: [{ uid: "owner", pos: 0, len: 4, type: 0 }],
    quote: {
      msgId: "999",
      cliMsgId: "888",
      senderId: "user-300",
      senderName: "Tran B",
      text: "Câu hỏi cũ",
    },
  })
})
```

- [ ] **Step 2: Run test để xác nhận FAIL trước khi sửa**

Run: `pnpm --filter @chatbotx.io/integration-zalo-personal test -- __tests__/helpers.test.ts`
Expected: FAIL vì `toZaloPersonalPayload` đang trả `null` cho `ThreadType.Group`.

- [ ] **Step 3: Cập nhật `schema.ts`, `runtime/payload.ts`, `runtime/listener.ts`**

- Tại `schema.ts`: định nghĩa `zaloMentionSchema`, `zaloQuoteSchema`, mở rộng `zaloPersonalMessagePayloadSchema` với `threadType` (default `"user"` để tương thích ngược job cũ đang nằm trong Redis queue), `senderId`, `mentions`, `quote`; định nghĩa `zaloPersonalGroupEventPayloadSchema`.
- Tại `runtime/payload.ts`:
  - Hỗ trợ `message.type === ThreadType.User || message.type === ThreadType.Group`.
  - Với `ThreadType.User`: `senderId = message.isSelf ? ownUserId : threadId`.
  - Với `ThreadType.Group`: `threadId = String(message.threadId ?? "")`, `senderId = String(data.uidFrom ?? "")`.
  - Ánh xạ `data.mentions` và `data.quote` an toàn (loại bỏ field rỗng).
  - Thêm `toZaloPersonalGroupEventPayload(event, ownUserId)` chuẩn hóa `GroupEvent` (`join`, `leave`, `remove_member`, `block_member`, `add_admin`, `remove_admin`, `update`, `update_avatar`).
- Tại `runtime/listener.ts`: gắn `listener.on("group_event", ...)` gọi `handlers.onGroupEvent?.(payload)`.

- [ ] **Step 4: Run test và xác nhận PASS**

Run: `pnpm --filter @chatbotx.io/integration-zalo-personal test`
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add integrations/zalo-personal/
git commit -m "feat(zalo-personal): parse group messages, mentions, quotes, and group events"
```

---

### Task 3: Cập nhật Handlers gửi/nhận tin, Typing, Profile & Group Query Actions trong `integrations/zalo-personal`

**Files:**
- Create: `integrations/zalo-personal/src/lib/thread-target.ts`
- Modify: `integrations/zalo-personal/src/handlers/message/incoming-message.ts`
- Modify: `integrations/zalo-personal/src/handlers/message/outgoing-message.ts`
- Modify: `integrations/zalo-personal/src/handlers/conversation.ts`
- Modify: `integrations/zalo-personal/src/handlers/contact.ts`
- Modify: `integrations/zalo-personal/src/actions.ts`
- Modify: `integrations/zalo-personal/src/schema.ts`
- Modify: `integrations/zalo-personal/src/index.ts`
- Test: `integrations/zalo-personal/__tests__/group-handlers.test.ts`

**Interfaces:**
- Produces:
  - `parseZaloThreadTarget(sourceId: string): { threadId: string; threadType: ThreadType }` (`"group:<id>"` -> `ThreadType.Group`, còn lại -> `ThreadType.User`)
  - `buildZaloGroupSourceId(groupId: string): string` (`"group:" + groupId`)
  - `ZaloPersonalActions`: `listGroups`, `getGroupDetails` (gọi `getGroupInfo` + `getGroupMembersInfo` batch tối đa 50 UID/lần)
  - `receiveMessage`: trả về `contact: { sourceId: isGroup ? "group:" + threadId : threadId }` và gắn `mentions`/`quote`/sender metadata (`senderExternalUserId`, `senderDisplayName`) vào `message.contentAttributes` (không nối `[Tên]:` vào `text`).

- [ ] **Step 1: Viết test (RED) cho `parseZaloThreadTarget`, `receiveMessage` (Group), `outgoing-message` (Group + mentions + quote), `sendTyping` (Group), `getProfile` (Group)**

Tạo `integrations/zalo-personal/__tests__/group-handlers.test.ts` mock `zca-js` API để test:
1. `parseZaloThreadTarget("group:123")` trả `{ threadId: "123", threadType: ThreadType.Group }`.
2. `receiveMessage` với payload nhóm: trả `contact.sourceId = "group:123"`, giữ nguyên `message.text` (không bị ép `[Tên]:`), truyền `mentions`, `quote`, `zaloSender: { uid, name }` trong `contentAttributes`.
3. `sendMessage` với `contact.sourceId = "group:123"` và `contentAttributes.mentions`/`quote`: gọi `api.sendMessage({ msg, mentions, quote }, "123", ThreadType.Group)`.
4. `sendTyping` với `contact.sourceId = "group:123"`: gọi `api.sendTypingEvent("123", ThreadType.Group)` (không truyền `DestType.User`).
5. `getProfile` với `contact.sourceId = "group:123"`: gọi `api.getGroupInfo("123")`.

- [ ] **Step 2: Run test để xác nhận FAIL**

Run: `pnpm --filter @chatbotx.io/integration-zalo-personal test -- __tests__/group-handlers.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `lib/thread-target.ts` và cập nhật các handler + `actions.ts`**

- `lib/thread-target.ts`:
  ```ts
  export const ZALO_GROUP_SOURCE_PREFIX = "group:"
  export const buildZaloGroupSourceId = (groupId: string) =>
    `${ZALO_GROUP_SOURCE_PREFIX}${groupId}`
  export const parseZaloThreadTarget = (sourceId: string) =>
    sourceId.startsWith(ZALO_GROUP_SOURCE_PREFIX)
      ? {
          threadId: sourceId.slice(ZALO_GROUP_SOURCE_PREFIX.length),
          threadType: ThreadType.Group,
        }
      : { threadId: sourceId, threadType: ThreadType.User }
  ```
- `incoming-message.ts`:
  - Khi `payload.threadType === "group"`: set `contact.sourceId = buildZaloGroupSourceId(payload.threadId)`, không gán `contact.firstName = payload.senderName` (tránh tên thành viên đè lên tên Nhóm!).
  - Trong `toIncomingMessage`, nếu `payload.threadType === "group"` giữ metadata tạm `contentAttributes: { ...(payload.mentions?.length ? { mentions: payload.mentions } : {}), ...(payload.quote ? { quote: payload.quote } : {}), zaloGroupSender: { uid: payload.senderId, name: payload.senderName } }`.
- `outgoing-message.ts`:
  - Dùng `parseZaloThreadTarget(contact.sourceId)` cho cả text và attachments.
  - Đọc `mentions` và `quote` (nếu tin nhắn đi mang theo `contentAttributes`) truyền vào `api.sendMessage`.
- `conversation.ts`:
  - Dùng `parseZaloThreadTarget(contact.sourceId)`: `threadType === ThreadType.Group ? api.sendTypingEvent(threadId, ThreadType.Group) : api.sendTypingEvent(threadId, ThreadType.User, DestType.User)`.
- `contact.ts` & `actions.ts`:
  - Trong `getProfile`: nếu `group:` gọi `api.getGroupInfo(threadId)`, map `firstName = info.name`, `avatar = info.fullAvt || info.avt`.
  - Bổ sung `listGroups` (`api.getAllGroups()`, chunk `getGroupInfo` 50 nhóm/lần) và `getGroupDetails` (`getGroupInfo` + batch `getGroupMembersInfo` 50 UID/lần).

- [ ] **Step 4: Run test & typecheck**

Run:
```bash
pnpm --filter @chatbotx.io/integration-zalo-personal test
pnpm --filter @chatbotx.io/integration-zalo-personal check-types
```
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add integrations/zalo-personal/
git commit -m "feat(zalo-personal): support group send, typing, profile, and group query actions"
```

---

## Phase 2: Database Schema, Relations, Workspace Purge & Migration

### Task 4: Thêm Schema `ChannelGroup`, `ChannelGroupMember`, mở rộng `Contact`, `Conversation`, `IntegrationZaloPersonal`

**Files:**
- Modify: `packages/database/src/partials/contact.ts`
- Create: `packages/database/src/partials/channel-group.ts`
- Modify: `packages/database/src/partials/index.ts`
- Create: `packages/database/src/schema/channel-group.ts`
- Create: `packages/database/src/schema/channel-group-member.ts`
- Modify: `packages/database/src/schema/contact.ts`
- Modify: `packages/database/src/schema/conversation.ts`
- Modify: `packages/database/src/schema/integration-zalo-personal.ts`
- Modify: `packages/database/src/schema/index.ts`
- Create: `packages/database/src/relations/channel-group.ts`
- Create: `packages/database/src/relations/channel-group-member.ts`
- Modify: `packages/database/src/relations/contact.ts`
- Modify: `packages/database/src/relations/conversation.ts`
- Modify: `packages/database/src/relations/inbox.ts`
- Modify: `packages/database/src/relations/workspace.ts`
- Modify: `packages/database/src/relations/index.ts`
- Modify: `packages/database/src/repositories/workspace-purge/tables.ts`

**Interfaces:**
- Produces:
  - `contactKinds` (`"contact" | "group"`), `channelGroupMemberRoles` (`"owner" | "admin" | "member"`), `groupReceiveModes` (`"all" | "allowlist" | "off"`), `groupAiTriggerModes` (`"mention_or_prefix" | "all" | "off"`)
  - `channelGroupModel` (`ChannelGroup`), `channelGroupMemberModel` (`ChannelGroupMember`)
  - `contactModel.kind`, `conversationModel.groupId`, `integrationZaloPersonalModel.groupReceiveMode / groupAiTriggerMode / groupAiTriggerPrefixes`

- [ ] **Step 1: Khai báo Partials & Schema mới**

- Trong `packages/database/src/partials/contact.ts`: thêm `contactKinds = z.enum(["contact", "group"])`.
- Tạo `packages/database/src/partials/channel-group.ts`: định nghĩa `channelGroupMemberRoles`, `groupReceiveModes`, `groupAiTriggerModes` và types `GroupMessageSenderMeta`, `GroupMessageMention`, `GroupMessageQuote`, `GroupMessageEventMeta`.
- Tạo `packages/database/src/schema/channel-group.ts` và `channel-group-member.ts` với đầy đủ leading indexes cho `workspaceId`, `inboxId`, `groupId`, unique indexes, và partial index `WHERE linkedContactId IS NOT NULL` cho `linkedContactId` (`ON DELETE SET NULL`).
- Trong `contact.ts`: thêm `kind: contactKind().notNull().default("contact")` và `index("idx_contact_workspace_kind_created_at").on(table.workspaceId, table.kind, table.createdAt)`.
- Trong `conversation.ts`: thêm `groupId: bigintAsString().references(() => channelGroupModel.id, { onDelete: "set null", onUpdate: "cascade" })` và `index("Conversation_groupId_idx").on(table.groupId).where(sql\`${table.groupId} IS NOT NULL\`)`.
- Trong `integration-zalo-personal.ts`: thêm `groupReceiveMode`, `groupAiTriggerMode`, `groupAiTriggerPrefixes` (lưu ý: đây là 3 cột cấu hình không phải DB default mismatch; dùng Postgres `default` ở SQL migration chuẩn xác — kiểm tra `schema-default-parity.test.ts`).

- [ ] **Step 2: Khai báo Relations & Workspace Purge**

- Tạo `relations/channel-group.ts` và `relations/channel-group-member.ts`; cập nhật relations cho `contact.ts`, `conversation.ts`, `inbox.ts`, `workspace.ts`.
- Import và spread `channelGroupRelations`, `channelGroupMemberRelations` vào `packages/database/src/relations/index.ts`.
- Trong `packages/database/src/repositories/workspace-purge/tables.ts`: thêm `"ChannelGroupMember"` và `"ChannelGroup"` vào `HEAVY_WORKSPACE_TABLES` theo thứ tự trước `"Contact"` và `"Inbox"`.

- [ ] **Step 3: Sinh migration (KHÔNG chạy `db:migrate`) và kiểm tra drift + purge tests**

Run:
```bash
pnpm --filter @chatbotx.io/database make:migration add_channel_groups
pnpm --filter @chatbotx.io/database db:check-drift
pnpm --filter @chatbotx.io/database test
```
Expected:
- File SQL migration sinh ra hợp lệ, có đủ `CREATE INDEX` cho mọi FK, partial index cho `linkedContactId` và `Conversation.groupId`.
- `db:check-drift` PASS.
- `workspace-purge-coverage.test.ts`, `purge-fk-indexes.test.ts`, `schema-default-parity.test.ts` đều PASS.

- [ ] **Step 4: Commit schema + migration (chưa apply DB)**
```bash
git add packages/database/
git commit -m "feat(database): add ChannelGroup and ChannelGroupMember schema and migration"
```

---

## Phase 3: Cô lập CRM/Broadcast/MAC & Lớp Repository / Business

### Task 5: Lọc `Contact.kind = "contact"` khỏi Contacts CRM, Broadcast, Contact Filter & MAC

**Files:**
- Modify: `packages/database/src/repositories/contact/repository.ts`
- Modify: `packages/business/src/contact/service.ts`
- Modify: `packages/business/src/contact-export/service.ts` (hoặc nơi xuất CSV)
- Modify: `packages/business/src/broadcast/service.ts`
- Modify: `packages/analytics/src/services/mac-tracking.service.ts`
- Test: `packages/business/__tests__/contact-group-isolation.test.ts`

**Interfaces:**
- Produces: Các truy vấn CRM mặc định chỉ trả về `kind = "contact"`, giữ Group Anchor ẩn khỏi danh sách khách hàng, xuất CSV, Contact Filter và Broadcast. `macTrackingService` bỏ qua khi `contactKind === "group"`.

- [ ] **Step 1: Viết test (RED) xác minh `Contact.kind = "group"` bị loại khỏi `listContacts`, Broadcast targeting và MAC**

Tạo `packages/business/__tests__/contact-group-isolation.test.ts` test rằng một bản ghi `Contact` có `kind: "group"` sẽ không xuất hiện trong kết quả danh sách Contacts và Broadcast targets.

- [ ] **Step 2: Run test để xác nhận FAIL**

Run: `pnpm --filter @chatbotx.io/business test -- __tests__/contact-group-isolation.test.ts`
Expected: FAIL.

- [ ] **Step 3: Áp dụng điều kiện lọc `kind = "contact"` tập trung**

- Trong `packages/database/src/repositories/contact/repository.ts`: ở các query liệt kê/đếm/tìm kiếm Contacts workspace-scoped (`findManyWithFilters`, `count`, `search`, export), thêm `eq(contactModel.kind, "contact")` (chỉ hàm chuyên biệt `findOrCreateGroupAnchor` mới tạo/đọc `kind = "group"`).
- Trong `packages/business/src/broadcast/service.ts`: đảm bảo nhánh quét audience `lastInteraction: hasNoValue` cũng kèm `eq(contactModel.kind, "contact")`.
- Trong `packages/analytics/src/services/mac-tracking.service.ts` và call site `apps/worker/src/events/message/listener.ts`: bỏ qua ghi nhận MAC nếu hội thoại thuộc về Group (`groupId !== null` hoặc `contact.kind === "group"`).

- [ ] **Step 4: Run tests**

Run:
```bash
pnpm --filter @chatbotx.io/business test
pnpm --filter @chatbotx.io/analytics test
```
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add packages/database/ packages/business/ packages/analytics/ apps/worker/src/events/message/
git commit -m "feat(business): isolate group anchor contacts from CRM, broadcast, and MAC"
```

---

### Task 6: Tạo `ChannelGroupRepository` & `ChannelGroupService` (kèm auto-link & promote Contact)

**Files:**
- Create: `packages/database/src/repositories/channel-group/repository.ts`
- Create: `packages/database/src/repositories/channel-group/index.ts`
- Modify: `packages/database/src/repositories/index.ts`
- Create: `packages/business/src/channel-group/service.ts`
- Create: `packages/business/src/channel-group/index.ts`
- Modify: `packages/business/src/index.ts`
- Modify: `packages/business/src/integration-zalo-personal/service.ts`
- Test: `packages/business/__tests__/channel-group.service.test.ts`

**Interfaces:**
- Produces trên `channelGroupService`:
  - `ensureGroupConversation({ workspaceId, inboxId, channel, groupSourceId, name, avatar, memberCount })`
  - `upsertMember({ workspaceId, groupId, externalUserId, displayName, zaloName, avatar, role })` (tự lookup `ContactInbox` cùng `(inboxId, sourceId = externalUserId)` để điền `linkedContactId`)
  - `linkContactToMatchingMembers({ workspaceId, inboxId, externalUserId, contactId })` (gọi khi có chat 1:1 mới để link ngược vào các nhóm đã tham gia)
  - `markMemberLeft({ workspaceId, groupId, externalUserId })`
  - `listGroups({ workspaceId, inboxId?, search?, cursor?, limit? })`
  - `getGroupByConversationId({ workspaceId, conversationId })`
  - `listMembers({ workspaceId, groupId, search?, includeLeft?, cursor?, limit? })`
  - `updateGroupSettings({ workspaceId, groupId, isAllowed?, aiTriggerMode?, aiTriggerPrefixes? })`
  - `promoteMemberToContact({ workspaceId, memberId })` (tạo `Contact` `kind: "contact"` + `ContactInbox` `source: "direct"` + DM `Conversation`, gắn `linkedContactId`)
- Produces trên `integrationZaloPersonalService`:
  - `updateGroupSettings({ workspaceId, integrationId, groupReceiveMode, groupAiTriggerMode, groupAiTriggerPrefixes })`

- [ ] **Step 1: Viết unit test (RED) cho `channelGroupService`**

Test các case:
1. `ensureGroupConversation` tạo đúng 1 `ChannelGroup`, 1 `Contact` (`kind = "group"`), 1 `ContactInbox` (`sourceId = "group:<id>"`), 1 `Conversation` (`groupId`, `sourceId = "group:<id>"`), và idempotent khi gọi lần 2.
2. `upsertMember` tự động gắn `linkedContactId` nếu `ContactInbox` 1:1 với `sourceId = externalUserId` đã tồn tại.
3. `linkContactToMatchingMembers` tự điền `linkedContactId` cho member có sẵn khi 1:1 Contact vừa được tạo.
4. `promoteMemberToContact` tạo `Contact` thật (`kind = "contact"`) và không tạo trùng nếu gọi lại lần 2.

- [ ] **Step 2: Run test để xác nhận FAIL**

Run: `pnpm --filter @chatbotx.io/business test -- __tests__/channel-group.service.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement Repository và Service**

Viết `packages/database/src/repositories/channel-group/repository.ts` và `packages/business/src/channel-group/service.ts` tuân thủ Invariant 9 và `workspace-purge` (mọi truy vấn đều scoped theo `workspaceId`). Thêm `updateGroupSettings` vào `packages/business/src/integration-zalo-personal/service.ts`.

- [ ] **Step 4: Run tests & typecheck**

Run:
```bash
pnpm --filter @chatbotx.io/business test -- __tests__/channel-group.service.test.ts
pnpm --filter @chatbotx.io/database check-types
pnpm --filter @chatbotx.io/business check-types
```
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add packages/database/ packages/business/
git commit -m "feat(business): add ChannelGroupRepository and ChannelGroupService"
```

---

## Phase 4: Worker Listener, Group Message Ingestion & AI `@mention` Filtering

### Task 7: Hàng đợi `group_event` & Xử lý sự kiện Nhóm trên Worker

**Files:**
- Modify: `packages/worker-config/src/...` (thêm job type `zaloPersonalGroupEvent` trên queue phù hợp)
- Modify: `apps/worker/src/zalo-personal/listener-supervisor.ts`
- Create: `apps/worker/src/zalo-personal/group-event.ts`
- Modify: `apps/worker/src/integration/worker.ts` (hoặc queue consumer tương ứng)
- Test: `apps/worker/__tests__/zalo-personal-group-event.test.ts`

**Interfaces:**
- Consumes: `ZaloPersonalGroupEventPayload` từ `@chatbotx.io/integration-zalo-personal`, `channelGroupService`
- Produces: Job consumer bọc `withBlockedOwnerGuard` (Invariant 15) cập nhật `ChannelGroup` / `ChannelGroupMember` và lưu tin nhắn hệ thống (`senderType: "system"`, `contentAttributes.groupEvent`) + phát Realtime khi có `join`, `leave`, `remove_member`, `update` (đổi tên/ảnh nhóm).

- [ ] **Step 1: Viết test (RED) cho `handleZaloPersonalGroupEvent`**

Test các case:
1. Sự kiện `join` khi nhóm đang tồn tại: upsert member mới + chèn 1 system message `groupEvent: { type: "join", ... }`.
2. Sự kiện `remove_member` / `leave`: gọi `markMemberLeft` + chèn system message.
3. Sự kiện `update` đổi tên nhóm: cập nhật `ChannelGroup.name` + `Contact.firstName` (anchor) + chèn system message.
4. Nhóm chưa nằm trong DB (ví dụ chế độ `allowlist` hoặc `off`): bỏ qua an toàn không tạo nhóm rác.

- [ ] **Step 2: Run test để xác nhận FAIL**

Run: `pnpm --filter worker test -- __tests__/zalo-personal-group-event.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement job type, `listener-supervisor.ts` hook & worker consumer (với `withBlockedOwnerGuard`)**

- Nối `onGroupEvent` từ `startZaloPersonalListener` -> enqueue job với jobId khử trùng `zalop-grp-<zaloUserId>-<groupId>-<eventType>-<ts>`.
- Trong consumer `group-event.ts`: bọc `withBlockedOwnerGuard` (Invariant 15), đồng bộ dữ liệu nhóm/thành viên và phát sự kiện Realtime qua `apps/worker` publisher để Inbox UI cập nhật ngay.

- [ ] **Step 4: Run test**

Run: `pnpm --filter worker test -- __tests__/zalo-personal-group-event.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add packages/worker-config/ apps/worker/
git commit -m "feat(worker): handle zalo personal group_event updates and system messages"
```

---

### Task 8: Cập nhật `received-message.ts` cho Group Ingestion, Auto-Link Member & Profile Caching

**Files:**
- Modify: `apps/worker/src/integration/handlers/received-message.ts`
- Modify: `apps/worker/src/integration/handlers/zalo-personal-steps.ts`
- Test: `apps/worker/__tests__/zalo-personal-group-receive.test.ts`

**Interfaces:**
- Consumes: `channelGroupService`, `integrationZaloPersonal` row, `zaloPersonalActions.getGroupDetails`, Redis cache cho group/member TTL
- Produces: Tin nhắn nhóm được lưu với `contentAttributes.groupSender` (`memberId`, `externalUserId`, `displayName`, `avatar`, `linkedContactId`), `mentions`, `quote`; tin nhắn 1:1 mới tự chạy `linkContactToMatchingMembers`; các flow step `zaloPersonalFindUser` / `zaloPersonalFriendRequest` được guard an toàn khi chạy trên Group Anchor.

- [ ] **Step 1: Viết test (RED) cho `received-message.ts` với nhóm Zalo**

Test:
1. Khi `groupReceiveMode === "off"`: tin nhắn nhóm bị drop trước khi tạo Conversation/Message.
2. Khi `groupReceiveMode === "allowlist"` và nhóm chưa được cho phép (`isAllowed !== true`): bị drop.
3. Khi `groupReceiveMode === "all"`: tạo/lấy `ChannelGroup` + Group Anchor `Conversation`, upsert `ChannelGroupMember` (lấy avatar/tên nếu chưa cache, tự link `linkedContactId` nếu có 1:1), lưu `Message` giữ nguyên `text` gốc và đầy đủ `contentAttributes.groupSender`.
4. Khi có tin nhắn 1:1 mới từ UID đã từng nhắn trong nhóm: tự gắn `linkedContactId` ngược lại `ChannelGroupMember`.

- [ ] **Step 2: Run test để xác nhận FAIL**

Run: `pnpm --filter worker test -- __tests__/zalo-personal-group-receive.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement logic Group trong `received-message.ts` & guard `zalo-personal-steps.ts`**

- Tại `received-message.ts`:
  - Nhận diện `isGroupSource = inbox.channel === "zaloPersonal" && parsedMessage.contact.sourceId.startsWith("group:")`.
  - Áp dụng gate `groupReceiveMode` (`off` / `allowlist` / `all`).
  - Dùng Redis cache (`zalo-personal:group-info:<inboxId>:<groupId>`, TTL 15 phút) và `zalo-personal:member-info:<inboxId>:<uid>` (TTL 6 giờ) để fetch `getGroupDetails` khi cần mà không spam API Zalo.
  - Gắn `groupSender` vào `incomingMessage.contentAttributes` trước khi lưu `Message`.
  - Trong `createNewContactAndContactInbox`: khi `kind === "contact"` trên kênh `zaloPersonal`, gọi `channelGroupService.linkContactToMatchingMembers(...)`.
- Tại `zalo-personal-steps.ts`: nếu `contact.kind === "group"` và `userId` không được truyền tường minh, dừng bước `zaloPersonalFriendRequest` bằng nhánh lỗi hợp lệ thay vì gửi request tới `group:...`.

- [ ] **Step 4: Run tests**

Run:
```bash
pnpm --filter worker test -- __tests__/zalo-personal-group-receive.test.ts __tests__/zalo-personal-steps.test.ts
```
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add apps/worker/
git commit -m "feat(worker): ingest zalo group messages with member resolution and 1:1 linking"
```

---

### Task 9: Bộ lọc AI `@mention` / Tiền tố & Định dạng Context/Reply cho Nhóm

**Files:**
- Create: `apps/worker/src/integration/handlers/automated-response/group-trigger.ts`
- Modify: `apps/worker/src/integration/handlers/automated-response/index.ts`
- Modify: `apps/worker/src/integration/handlers/automated-response/run-agent-reply.ts`
- Modify: `packages/ai/src/server/...` (hàm chuẩn hóa conversation history cho AI Agent)
- Test: `apps/worker/__tests__/automated-response-group-trigger.test.ts`

**Interfaces:**
- Produces:
  - `evaluateGroupAutomationTrigger({ conversation, triggerMessage, integration })`: trả `{ allowed: boolean; normalizedText: string | null }`
  - Khi `conversation.groupId !== null`: context đưa cho LLM format role `user` thành `[Tên thành viên]: nội dung`, thêm hướng dẫn system prompt không tự lặp prefix, và khi gửi trả lời đính kèm `quote` về `triggerMessage`.

- [ ] **Step 1: Viết test (RED) cho `evaluateGroupAutomationTrigger` và `runAgentReply` trên nhóm**

Test:
1. Tin nhắn nhóm bình thường (không `@mention` `zaloUserId`, không có tiền tố `/ai` hay `/bot`) → `{ allowed: false }`, `processAutomatedResponse` return sớm không gọi AI Agent/Keywords.
2. Tin nhắn có `mentions` chứa `uid === zaloUserId` → `{ allowed: true }`.
3. Tin nhắn bắt đầu bằng `/bot hãy báo giá` → `{ allowed: true, normalizedText: "hãy báo giá" }`.
4. `aiTriggerMode === "off"` → `{ allowed: false }`; `aiTriggerMode === "all"` → `{ allowed: true }`.
5. Phản hồi từ `runAgentReply` trong nhóm mang `quote` trỏ tới `triggerMessage.sourceId`.

- [ ] **Step 2: Run test để xác nhận FAIL**

Run: `pnpm --filter worker test -- __tests__/automated-response-group-trigger.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `group-trigger.ts`, tích hợp vào `automated-response` & `packages/ai`**

- Trong `automated-response/index.ts`: ngay sau khi lấy `triggerMessage`, nếu `conversation.groupId !== null`, gọi `evaluateGroupAutomationTrigger`. Nếu `!allowed` thì `return` ngay; nếu `allowed` thì dùng `normalizedText` cho Keyword / Product Search / AI Agent.
- Trong context builder: format message có `contentAttributes.groupSender` thành `[<displayName>]: <text>`, thêm system note ngắn khi đang ở group chat.
- Trong `runAgentReply.ts`: gắn `contentAttributes.quote` từ `triggerMessage` (nếu có `sourceId`) để kênh Zalo gửi reply có trích dẫn đúng tin nhắn người hỏi.

- [ ] **Step 4: Run tests & typecheck**

Run:
```bash
pnpm --filter worker test -- __tests__/automated-response-group-trigger.test.ts
pnpm --filter @chatbotx.io/ai check-types
pnpm --filter worker check-types
```
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add packages/ai/ apps/worker/
git commit -m "feat(ai-worker): gate group automation by mention or command prefix and quote replies"
```

---

## Phase 5: Public & Private oRPC APIs, Actions & CLI/MCP Surface (Agent-First)

### Task 10: Xây dựng Feature API `channel-groups` & Mở rộng `integration-zalo-personal` / `messages`

**Files:**
- Create: `apps/builder/src/features/channel-groups/schema/index.ts`
- Create: `apps/builder/src/features/channel-groups/api/public.ts`
- Create: `apps/builder/src/features/channel-groups/api/private.ts`
- Create: `apps/builder/src/features/channel-groups/api/index.ts`
- Create: `apps/builder/src/features/channel-groups/actions/update-group-settings.action.ts`
- Create: `apps/builder/src/features/channel-groups/actions/sync-group-members.action.ts`
- Create: `apps/builder/src/features/channel-groups/actions/promote-member.action.ts`
- Modify: `apps/builder/src/routers/public.ts`
- Modify: `apps/builder/src/routers/index.ts`
- Modify: `apps/builder/src/features/integration-zalo-personal/api/public.ts`
- Modify: `apps/builder/src/features/integration-zalo-personal/api/index.ts`
- Modify: `apps/builder/src/features/conversations/schema/resource.ts` & `apps/builder/src/features/conversations/queries/list-conversations.query.ts`
- Modify: `apps/builder/src/features/messages/actions/create-message.action.ts` & `apps/builder/src/features/messages/api/public.ts`
- Test: `apps/builder/__tests__/channel-groups-api.test.ts`

**Interfaces:**
- Produces (Public API `/v1/channel-groups/*` & `/v1/zalo-personal/*` + Private oRPC):
  - `channelGroups.list`, `channelGroups.get`, `channelGroups.listMembers`, `channelGroups.syncMembers`, `channelGroups.updateSettings`, `channelGroups.promoteMemberToContact`
  - `zaloPersonal.listLiveGroups`, `zaloPersonal.updateGroupSettings`
  - `ConversationResource` mở rộng thêm optional `group: { id, sourceId, name, avatar, memberCount, aiTriggerMode, aiTriggerPrefixes, isAllowed } | null`
  - `messages.send` / `createMessageAction` chấp nhận optional `mentions` và `quoteMessageId`

- [ ] **Step 1: Viết test (RED) cho `channelGroups` public API & `ConversationResource.group`**

Test tenant/workspace isolation, auth scope, `updateSettings`, `promoteMemberToContact`, và xác nhận `edge-instrumentation-graph.test.ts` vẫn PASS (Invariant 25).

- [ ] **Step 2: Run test để xác nhận FAIL**

Run: `pnpm --filter builder test -- __tests__/channel-groups-api.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement Public/Private oRPC APIs, Server Actions, Conversation Mapper**

- Tạo `features/channel-groups/api/public.ts` (dùng `workspaceTokenAuthAPIForScope` + `mcpSpec`), `private.ts` (dùng `authorizedAPI` + `workspaceAuthorizedMidddleware` — 3 chữ `d` theo Invariant 1), gắn vào `routers/public.ts` và `routers/index.ts`.
- Đồng bộ `syncMembers` / `listLiveGroups` qua worker/integration action theo đúng quy ước `register-*` (giữ Edge graph sạch theo Invariant 25).
- Cập nhật `list-conversations.query.ts` join `channelGroupModel` (left join) để trả `group` trên `ConversationResource` và đảm bảo filter `kind` (`all` | `dm` | `group`) hoạt động mượt.
- Cập nhật `createMessageAction` & `messages.send` nhận `mentions` + `quoteMessageId` (tìm `sourceId`/`senderId` tin nhắn được quote trong `Message` để gắn vào `contentAttributes.quote` gửi xuống worker).

- [ ] **Step 4: Chạy tests + Edge instrumentation test + check CLI/MCP docs (`cli-mcp-docs` skill)**

Run:
```bash
pnpm --filter builder test -- __tests__/channel-groups-api.test.ts __tests__/edge-instrumentation-graph.test.ts
pnpm --filter chatbotx test
pnpm --filter chatbotx-mcp test
```
Cập nhật docs CLI/MCP nếu có thay đổi bề mặt OpenAPI theo đúng checklist của `.agents/skills/cli-mcp-docs/SKILL.md`.

- [ ] **Step 5: Commit**
```bash
git add apps/builder/ apps/cli/ apps/mcp-server/ docs/
git commit -m "feat(api): add channelGroups public/private APIs, mention/quote send, and group resource"
```

---

## Phase 6: Giao diện Builder Inbox, Composer `@mention` & Cài đặt Kênh

### Task 11: Inbox Conversation List Filter, `MessageItem` Member Avatar/Quote/System Event, Composer `@mention`

**Files:**
- Modify: `apps/builder/src/features/conversations/conversation-item.tsx`
- Modify: `apps/builder/src/features/conversations/conversation-filter.tsx`
- Modify: `apps/builder/src/features/messages/components/message-item.tsx`
- Modify: `apps/builder/src/features/messages/components/message-input.tsx`
- Create: `apps/builder/src/features/messages/components/group-mention-popover.tsx`
- Modify: `apps/builder/src/features/messages/message-list.tsx`
- Modify: `apps/builder/messages/en.json`
- Modify: `apps/builder/messages/vi.json` (và kiểm tra locale keys)
- Test: `apps/builder/src/features/messages/components/__tests__/group-message-ui.test.tsx`

**Interfaces:**
- Consumes: `ConversationResource.group`, `message.contentAttributes.groupSender / mentions / quote / groupEvent`, `orpc.channelGroups.listMembers`
- Produces:
  - `ConversationItem` hiện badge Nhóm + snippet `Tên: nội dung`
  - `MessageItem` render avatar + tên từng thành viên trên tin nhắn nhóm đến, khối trích dẫn `quote`, highlight `@mention`, và dòng thông báo hệ thống căn giữa cho `groupEvent`
  - `MessageInput` gợi ý thành viên khi gõ `@` (tính `pos`, `len`, `uid`) và thanh preview Quote phía trên ô nhập khi nhân viên bấm "Trích dẫn"

- [ ] **Step 1: Viết component test (RED) cho hiển thị avatar/tên thành viên, `groupEvent`, `quote` và `@mention` offset calculation**

- [ ] **Step 2: Run test để xác nhận FAIL**

Run: `pnpm --filter builder test -- src/features/messages/components/__tests__/group-message-ui.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement UI components & i18n keys (`en.json`, `vi.json`)**

- Trong `message-item.tsx`: giữ gọn component bằng helper riêng cho `GroupSenderHeader` (avatar + tên thành viên + nút mở chat 1:1 / lưu Contact), `QuotedMessagePreview`, và `GroupSystemEventRow`.
- Trong `message-input.tsx` + `group-mention-popover.tsx`: thêm state chọn `@mention` (tính toán chính xác vị trí `pos` & độ dài `len` trong chuỗi cuối cùng) và `replyingToMessage` để trích dẫn.
- Toàn bộ text hiển thị dùng `useTranslations()`, cập nhật `en.json` & `vi.json` (đảm bảo không sót key ở `fields.*`).

- [ ] **Step 4: Run test & typecheck**

Run:
```bash
pnpm --filter builder test -- src/features/messages/components/__tests__/group-message-ui.test.tsx
```
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add apps/builder/src/features/conversations/ apps/builder/src/features/messages/ apps/builder/messages/
git commit -m "feat(ui): render group member avatars, mentions, quotes, and system events in Inbox"
```

---

### Task 12: Panel Thành viên Nhóm ở Inbox & Màn hình Cài đặt Nhóm trên Kênh Zalo Personal

**Files:**
- Create: `apps/builder/src/features/channel-groups/components/channel-group-inbox-panel.tsx`
- Create: `apps/builder/src/features/channel-groups/components/group-members-list.tsx`
- Modify: `apps/builder/src/features/chat/chat-panes.tsx`
- Modify: `apps/builder/src/features/integration-zalo-personal/zalo-personal-manage.tsx`
- Create: `apps/builder/src/features/integration-zalo-personal/components/zalo-group-settings-dialog.tsx`
- Modify: `apps/builder/messages/en.json` & `apps/builder/messages/vi.json`
- Test: `apps/builder/__tests__/channel-group-panel.test.tsx`

**Interfaces:**
- Consumes: `channelGroups.get`, `channelGroups.listMembers`, `syncGroupMembersAction`, `updateGroupSettingsAction`, `promoteMemberAction`, `zaloPersonal.listLiveGroups`, `zaloPersonal.updateGroupSettings`
- Produces:
  - Right pane tự chuyển sang `ChannelGroupInboxPanel` khi `activeConversation.group != null` (tìm kiếm thành viên, badge Owner/Admin, "Mở chat 1:1" / "Lưu thành Contact", cấu hình AI tại nhóm, Assign nhân viên/Team)
  - Dialog cấu hình Nhóm trên từng tài khoản trong `ZaloPersonalManage` (chọn `Tất cả nhóm` / `Chỉ danh sách nhóm` / `Tắt`, tích chọn whitelist từ live Zalo groups, cấu hình tiền tố gọi AI).

- [ ] **Step 1: Viết test (RED) cho `ChannelGroupInboxPanel` và `ZaloGroupSettingsDialog`**

- [ ] **Step 2: Run test để xác nhận FAIL**

Run: `pnpm --filter builder test -- __tests__/channel-group-panel.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement Panel & Dialog, nhớ Invariant 21 (invalidate TanStack Query trên mọi mutation)**

- Trong `chat-panes.tsx`: khi `activeConversation?.group` khác null, render `ChannelGroupInboxPanel` thay vì `ContactInboxPanel`.
- Trong `ChannelGroupInboxPanel`: sau mỗi mutation (`updateGroupSettings`, `syncGroupMembers`, `promoteMember`), gọi invalidate query của `channelGroups` và `conversations` trước khi chuyển trang/mở chat 1:1 (Invariant 21).
- Trong `ZaloPersonalManage`: thêm nút **Quản lý Nhóm** mở `ZaloGroupSettingsDialog`.

- [ ] **Step 4: Run test**

Run: `pnpm --filter builder test -- __tests__/channel-group-panel.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add apps/builder/
git commit -m "feat(ui): add group members panel in Inbox and Zalo group channel settings"
```

---

## Phase 7: Xác minh Toàn hệ thống (Verification Gate) & Cập nhật Docs

### Task 13: Chạy Gate Kiểm tra Đầy đủ & Cập nhật Tài liệu

**Files:**
- Modify: `docs/zalo-personal.md` (cập nhật mục Group chats đã hỗ trợ, cấu hình `@mention`/tiền tố, public API mới)

- [ ] **Step 1: Cập nhật tài liệu `docs/zalo-personal.md`**

Bổ sung mô tả kiến trúc `ChannelGroup` / `ChannelGroupMember`, quy tắc AI `@mention`/tiền tố, hướng dẫn bật/tắt nhóm, danh sách Public API `channelGroups.*` và bước deploy migration `add_channel_groups`.

- [ ] **Step 2: Chạy toàn bộ verification gates (theo `testing-workflow` & `AGENTS.md`)**

Run theo thứ tự:
```bash
pnpm lint
pnpm check-types
pnpm test
```
Expected:
- `pnpm lint` (bao gồm `check:agent-instructions`, `check:invariants`, `db:check-drift`, `ultracite check`) -> 0 lỗi.
- `pnpm check-types` -> 0 lỗi TypeScript trên tất cả workspace.
- `pnpm test` -> toàn bộ suite PASS.

- [ ] **Step 3: Xin phê duyệt chạy `db:migrate` và chuẩn bị build Docker (`chatbotx-builder:zalo`, `chatbotx-worker:zalo`)**

Chỉ chạy `pnpm --filter @chatbotx.io/database db:migrate` sau khi user kiểm tra SQL migration và xác nhận đồng ý apply lên database.

- [ ] **Step 4: Commit docs**
```bash
git add docs/zalo-personal.md
git commit -m "docs(zalo-personal): document multi-participant group chat architecture and APIs"
```
