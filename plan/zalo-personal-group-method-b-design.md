# Thiết kế Kiến trúc: Hỗ trợ Nhóm Chat Zalo Personal (Phương án B — Multi-Participant)

**Ngày lập:** 2026-12-08  
**Trạng thái:** Bản thiết kế chờ duyệt (Draft Specification)  
**Phạm vi:** Giai đoạn 1 (Mức Tiêu chuẩn + Hướng tiếp cận 1 + Thành viên cấp Nhóm + AI `@mention`/tiền tố)

---

## 1. Tóm tắt Quyết định Thiết kế

Tài liệu này mô tả thiết kế dài hạn (**Phương án B**) để đưa nhóm chat Zalo Personal (`ThreadType.Group`) vào ChatbotX một cách bài bản, dựa trên các lựa chọn đã thống nhất:

1. **Kiến trúc dữ liệu (Hướng tiếp cận 1):** Tạo bộ bảng chuyên biệt `ChannelGroup` + `ChannelGroupMember` cho dữ liệu nhóm và thành viên, kết hợp 1 bản ghi **Group Anchor** (`Contact.kind = "group"`, `Conversation.groupId`, `Conversation.sourceId = "group:<groupId>"`) để tái sử dụng toàn bộ hạ tầng Inbox, Realtime, AI Agent, SLA, Assignment và giữ nguyên tính toàn vẹn của hypertable nén TimescaleDB `Message` (`contactInboxId NOT NULL`).
2. **Quản lý thành viên (Hướng 2):** Thành viên trong nhóm được lưu trong `ChannelGroupMember`, **không tạo rác `Contact` CRM**. Nếu một thành viên có cùng Zalo `uid` đã tồn tại trong `ContactInbox` 1:1 của cùng Inbox, hệ thống tự động liên kết `linkedContactId`; nhân viên có thể bấm **"Lưu thành Contact"** bất kỳ lúc nào để chuyển một thành viên thành khách hàng CRM thực thụ.
3. **AI Agent & Automation (Phương án 1):** Mặc định AI Agent / Keyword / Flow **chỉ kích hoạt trong nhóm khi có người `@mention` tài khoản Zalo chủ hoặc nhắn theo tiền tố/từ khóa kích hoạt** (ví dụ `/ai`, `!bot`), tránh làm phiền cả nhóm. Tin nhắn trò chuyện thường vẫn đổ về Inbox đầy đủ để nhân viên theo dõi và trả lời thủ công.
4. **Phạm vi Giai đoạn 1 (Mức 1):**
   - Nâng cấp `zca-js` từ `2.2.0` lên `2.4.0` (theo nguồn tham khảo tại `n8n-zalo-node/zca-js-main`, giữ lại patch `raw_frame` cho `phone-sync`).
   - Hỗ trợ nhận/gửi tin nhắn nhóm (text, ảnh/album, GIF, file, sticker, vị trí), hiển thị **avatar + tên từng thành viên** trên từng bong bóng chat.
   - Panel bên phải Inbox hiển thị **danh sách thành viên nhóm**, chức vụ (`Owner`/`Admin`/`Member`), liên kết chat 1:1 / nút "Lưu thành Contact".
   - Composer Inbox hỗ trợ **gõ `@` tag thành viên** (`mentions`) và **Quote/Reply** đúng tin nhắn người hỏi.
   - Hiển thị các sự kiện nhóm cơ bản (`join`, `leave`, `remove_member`, `update` đổi tên nhóm) thành dòng thông báo hệ thống giữa khung chat.
   - Cài đặt kênh cho phép bật/tắt nhận tin nhóm, chọn chế độ nhận (`Tất cả nhóm` / `Chỉ nhóm được chọn`), và cấu hình tiền tố gọi AI.

---

## 2. Kế thừa từ `n8n-zalo-node` (`zca-js 2.4.0` & `Zalo Personal SDK`)

Qua đối chiếu mã nguồn trong `n8n-zalo-node/`:

| Thành phần | Hiện tại ở ChatbotX (`zca-js 2.2.0`) | Nâng cấp / Học hỏi cho Phương án B |
|---|---|---|
| Phiên bản `zca-js` | `2.2.0` trong `pnpm-workspace.yaml` + `patches/zca-js@2.2.0.patch` | Nâng cấp lên `2.4.0` (từ `zca-js-main`), port lại patch `raw_frame` trong `dist/apis/listen.js` và `dist/cjs/apis/listen.cjs`. |
| Nhận tin nhắn nhóm | `integrations/zalo-personal/src/runtime/payload.ts` loại bỏ mọi message có `message.type !== ThreadType.User`. | Mở cho `ThreadType.User` và `ThreadType.Group`. Phân tách rõ `GroupMessage`: `threadId = data.idTo` (Group ID), người gửi là `data.uidFrom` & `data.dName`, kèm `data.mentions` (`TMention[]`) và `data.quote` (`TQuote`). |
| Typing indicator | `integrations/zalo-personal/src/handlers/conversation.ts` gọi cứng `ThreadType.User, DestType.User`. | Theo `zca-js-main/src/apis/sendTypingEvent.ts`: gọi `api.sendTypingEvent(groupId, ThreadType.Group)` (API dùng endpoint `/api/group/typing` với tham số `grid`, không gửi `destType`). |
| Gửi tin nhắn + Quote + Mention | `integrations/zalo-personal/src/handlers/message/outgoing-message.ts` chỉ gửi `{ msg }` tới `ThreadType.User`. | Mở rộng `sendMessage` nhận `ThreadType.Group`, truyền `mentions` (`{ pos, uid, len }`, `uid = "-1"` cho `@All`) và `quote` (`SendMessageQuote`) khi trả lời nhóm. |
| Sự kiện nhóm (`group_event`) | Chưa lắng nghe. | `zca-js` `Listener` emit sự kiện `"group_event"` với `GroupEventType` (`join`, `leave`, `remove_member`, `block_member`, `add_admin`, `remove_admin`, `update`, `update_avatar`, ...) và `updateMembers`. |
| Lịch sử nhóm (dự phòng Giai đoạn 2) | `zca-js 2.2.0` chỉ có `getGroupChatHistory` (`/api/group/history` — đã bị Zalo gỡ). | `zca-js 2.4.0` bổ sung `getCloudMessage` (`/api/cm/getrecentv2`, `/api/cm/getoldv2`) và `syncMessages` hỗ trợ `group/<id>`. Giai đoạn 1 chưa đồng bộ lịch sử cũ nhưng nền tảng thư viện đã sẵn sàng. |
| Node n8n (`Zalo Personal SDK`) | — | Mã JS đã bị obfuscate và một số lời gọi API bị lệch chữ ký (ví dụ `sendTypingEvent` truyền object); chỉ tham khảo thiết kế cấu hình kênh (`User` vs `Group`, `selfListen`) và nghiệp vụ `getGroupInfo`/`getGroupMembersInfo`. |

---

## 3. Kiến trúc Cơ sở Dữ liệu (Drizzle + PostgreSQL)

### 3.1. Bảng mới & Mở rộng Schema

#### A. Enum mới trong `packages/database/src/partials/contact.ts` & `channel-group.ts`
- `contactKinds`: `z.enum(["contact", "group"])` — mặc định `"contact"`.
- `channelGroupMemberRoles`: `z.enum(["owner", "admin", "member"])` — mặc định `"member"`.
- `groupReceiveModes`: `z.enum(["all", "allowlist", "off"])` — mặc định `"all"` hoặc cấu hình ở mức kênh.
- `groupAiTriggerModes`: `z.enum(["mention_or_prefix", "all", "off"])` — mặc định `"mention_or_prefix"`.

#### B. Mở rộng `Contact` (`packages/database/src/schema/contact.ts`)
- Thêm cột `kind: contactKindEnum().default("contact").notNull()`.
- Thêm index tổng hợp hỗ trợ lọc CRM nhanh: `index("idx_contact_workspace_kind_created_at").on(table.workspaceId, table.kind, table.createdAt)`.
- Quy ước:
  - Khách hàng 1:1 thông thường: `kind = "contact"`.
  - Bản ghi anchor đại diện cho 1 nhóm chat: `kind = "group"` (chỉ có 1 bản ghi cho mỗi `ChannelGroup`).

#### C. Bảng mới `ChannelGroup` (`packages/database/src/schema/channel-group.ts`)
| Cột | Kiểu | Ràng buộc / Ghi chú |
|---|---|---|
| `id` | `bigintAsString` | PK (`...sharedColumns`) |
| `workspaceId` | `bigintAsString` | `NOT NULL`, FK -> `Workspace.id` (`CASCADE`), **leading index** |
| `inboxId` | `bigintAsString` | `NOT NULL`, FK -> `Inbox.id` (`CASCADE`), index |
| `channel` | `text` | `NOT NULL` (hiện tại `"zaloPersonal"`, sẵn sàng cho `"telegram"`, `"whatsapp"`) |
| `sourceId` | `text` | `NOT NULL` (Zalo `groupId` gốc, không kèm prefix) |
| `name` | `text` | `NOT NULL` |
| `avatar` | `text` | Nullable |
| `memberCount` | `integer` | `NOT NULL DEFAULT 0` |
| `aiTriggerMode` | `groupAiTriggerModeEnum` | `NOT NULL DEFAULT "mention_or_prefix"` (cho phép override theo từng nhóm) |
| `aiTriggerPrefixes` | `jsonb` (`string[]`) | Nullable (nếu null dùng cấu hình mặc định của kênh) |
| `isAllowed` | `boolean` | `NOT NULL DEFAULT true` (dùng khi kênh ở chế độ `allowlist`) |
| `lastSyncedAt` | `timestamp` | Thời điểm sync `getGroupInfo` / thành viên gần nhất |
| `metadata` | `jsonb` | Lưu `adminIds`, `creatorId`, `groupType`, `setting` của Zalo |
| `createdAt`, `updatedAt` | `timestamp` | Từ `sharedColumns` |

- **Unique Index:** `uniqueIndex("ChannelGroup_inboxId_sourceId_key").on(table.inboxId, table.sourceId)`

#### D. Bảng mới `ChannelGroupMember` (`packages/database/src/schema/channel-group-member.ts`)
| Cột | Kiểu | Ràng buộc / Ghi chú |
|---|---|---|
| `id` | `bigintAsString` | PK (`...sharedColumns`) |
| `workspaceId` | `bigintAsString` | `NOT NULL`, FK -> `Workspace.id` (`CASCADE`), **leading index** |
| `groupId` | `bigintAsString` | `NOT NULL`, FK -> `ChannelGroup.id` (`CASCADE`), **leading index** |
| `externalUserId` | `text` | `NOT NULL` (Zalo UID thành viên) |
| `displayName` | `text` | `NOT NULL` |
| `zaloName` | `text` | Nullable |
| `avatar` | `text` | Nullable (URL ảnh đại diện từ `getGroupMembersInfo` / `getUserInfo`) |
| `role` | `channelGroupMemberRoleEnum` | `NOT NULL DEFAULT "member"` |
| `linkedContactId` | `bigintAsString` | Nullable, FK -> `Contact.id` (`ON DELETE SET NULL`), **partial index** `WHERE linkedContactId IS NOT NULL` |
| `lastSeenAt` | `timestamp` | Lần gần nhất nhắn tin hoặc xuất hiện khi sync |
| `leftAt` | `timestamp` | Nullable; đặt timestamp khi thành viên rời/bị xóa khỏi nhóm (giữ tên/avatar cho các tin nhắn lịch sử) |
| `createdAt`, `updatedAt` | `timestamp` | Từ `sharedColumns` |

- **Unique Index:** `uniqueIndex("ChannelGroupMember_groupId_externalUserId_key").on(table.groupId, table.externalUserId)`
- **Index tìm nhanh khi khách hàng nhắn 1:1 để tự liên kết:** `index("ChannelGroupMember_workspaceId_externalUserId_idx").on(table.workspaceId, table.externalUserId)`

#### E. Mở rộng `Conversation` (`packages/database/src/schema/conversation.ts`)
- Thêm cột `groupId: bigintAsString().references(() => channelGroupModel.id, { onDelete: "set null", onUpdate: "cascade" })`.
- Thêm **partial index** (theo đúng quy tắc `workspace-purge`):
  `index("Conversation_groupId_idx").on(table.groupId).where(sql\`${table.groupId} IS NOT NULL\`)`
- Trong luồng nhóm Zalo:
  - `Conversation.sourceId` đặt là `"group:" + groupId` (non-null, khớp với cơ chế tách non-DM có sẵn của ChatbotX).
  - `Conversation.groupId` trỏ về `ChannelGroup.id`.
  - `Conversation.contactId` trỏ về Group Anchor (`Contact` có `kind = "group"`), `ContactInbox.sourceId = "group:" + groupId`.

#### F. Mở rộng `IntegrationZaloPersonal` (`packages/database/src/schema/integration-zalo-personal.ts`)
Thêm cấu hình nhóm ở cấp kênh:
- `groupReceiveMode`: `groupReceiveModeEnum().notNull().default("all")` (`"all"` | `"allowlist"` | `"off"`).
- `groupAiTriggerMode`: `groupAiTriggerModeEnum().notNull().default("mention_or_prefix")`.
- `groupAiTriggerPrefixes`: `jsonb().$type<string[]>().notNull().default(["/ai", "/bot", "!bot"])`.

#### G. Metadata trên `Message.contentAttributes` (`packages/database/src/schema/message.ts`)
Không cần sửa schema vật lý của hypertable `Message` (`Message` giữ nguyên `contactInboxId NOT NULL`, `senderType = "contact" | "user" | "bot" | "system"`). Thay vào đó chuẩn hóa cấu trúc `contentAttributes`:
```ts
type GroupMessageContentAttributes = {
  groupSender?: {
    memberId: string
    externalUserId: string
    displayName: string
    avatar: string | null
    linkedContactId: string | null
  }
  mentions?: Array<{
    uid: string        // "-1" là @All
    pos: number
    len: number
    type: 0 | 1
    displayName?: string
  }>
  quote?: {
    msgId: string
    cliMsgId?: string | null
    senderId?: string | null
    senderName?: string | null
    text?: string | null
  }
  groupEvent?: {
    type: string       // "join" | "leave" | "remove_member" | "rename" | ...
    actorId?: string | null
    actorName?: string | null
    targets?: Array<{ uid: string; name: string }>
    newName?: string | null
  }
}
```
> **Lưu ý về ảnh/file:** Vì `groupSender` nằm trong `contentAttributes`, tin nhắn ảnh/video/file/sticker/vị trí **không bị chèn text `[Tên]:`** vào `message.text`.

### 3.2. Tuân thủ Bắt buộc Invariants DB & Workspace Purge
1. **Invariant 2 (`relations/index.ts`):** Import và spread `channelGroupRelations`, `channelGroupMemberRelations` vào object `relations` tổng; cập nhật quan hệ ở `conversation.ts`, `contact.ts`, `inbox.ts`, `workspace.ts`.
2. **Workspace Purge (`workspace-purge/SKILL.md`):**
   - Mọi FK mới (`workspaceId`, `inboxId`, `groupId`, `linkedContactId`) đều có index dẫn đầu (`linkedContactId` và `Conversation.groupId` dùng partial index `WHERE ... IS NOT NULL`).
   - Thêm `"ChannelGroupMember"` rồi đến `"ChannelGroup"` vào `HEAVY_WORKSPACE_TABLES` trong `packages/database/src/repositories/workspace-purge/tables.ts` (trước `"Contact"` và `"Inbox"`), đảm bảo xóa theo lô nhỏ không gây nghẽn khóa.
3. **Migration Safety:** Chỉ chạy `pnpm --filter @chatbotx.io/database make:migration <name>`, kiểm tra SQL sinh ra và chạy `pnpm --filter @chatbotx.io/database test` (bao gồm `workspace-purge-coverage.test.ts` & `purge-fk-indexes.test.ts`). Chỉ chạy `db:migrate` sau khi người dùng phê duyệt rõ ràng.

---

## 4. Cô lập CRM, Broadcast, Contact Filter & MAC

Để thực hiện đúng cam kết **Hướng 2** (nhóm & thành viên nhóm không làm rác CRM/Broadcast):

1. **Contacts CRM & Tìm kiếm (`packages/database/src/repositories/contact/repository.ts`, `contact-filter`):**
   - Tất cả hàm liệt kê, đếm, tìm kiếm và xuất CSV (`contact-export`) mặc định thêm điều kiện `eq(contactModel.kind, "contact")`.
   - `contactFilterService` mặc định chặn `kind = "group"` trừ khi caller nội bộ yêu cầu rõ cho Inbox.
2. **Broadcast (`packages/business/src/broadcast/service.ts`):**
   - Broadcast DM vốn đã lọc `isNull(conversationModel.sourceId)` (nên `sourceId = "group:<id>"` đã bị loại). Bổ sung thêm điều kiện `eq(contactModel.kind, "contact")` khi quét đối tượng `lastInteraction: hasNoValue` để chắc chắn Group Anchor không bao giờ lọt vào Broadcast.
3. **MAC Quota (`packages/analytics/src/services/mac-tracking.service.ts` & `received-message.ts`):**
   - Không tạo `Contact` cho 100–200 thành viên nhóm nên không nhân bản MAC.
   - Tại `detectContactAndConversation` và `macTrackingService`: bổ sung cờ bỏ qua hoặc cấu hình rõ cho `Contact.kind === "group"` (đề xuất: không tính Group Anchor như 1 khách hàng MAC riêng, hoặc tách metric riêng — quyết định mặc định là skip MAC claim khi `contact.kind === "group"` để nhóm nội bộ/cộng đồng không đốt quota khách hàng).
4. **Liên kết hai chiều `Contact` 1:1 ↔ `ChannelGroupMember`:**
   - Khi thành viên UID `U` nhắn trong nhóm → tìm `ContactInbox` có `(inboxId, sourceId = U)`. Nếu đã có → gán `ChannelGroupMember.linkedContactId = contactInbox.contactId`.
   - Ngược lại, khi một người UID `U` nhắn tin 1:1 lần đầu (`createNewContactAndContactInbox`) → cập nhật hàng loạt `ChannelGroupMember.linkedContactId = newContact.id` cho các bản ghi cùng `(workspaceId, externalUserId = U)` chưa liên kết.
   - Khi nhân viên bấm **"Lưu thành Contact"** trên panel thành viên nhóm: gọi `integrationZaloPersonalService.promoteGroupMemberToContact` tạo `Contact` + `ContactInbox` (`sourceId = U`, `source = "direct"`), tạo/lấy DM `Conversation` và gắn `linkedContactId`.

---

## 5. Tầng Integration `@chatbotx.io/integration-zalo-personal` & `zca-js 2.4.0`

### 5.1. Nâng cấp `zca-js` 2.4.0
- Cập nhật `pnpm-workspace.yaml` từ `zca-js: 2.2.0` → `2.4.0`.
- Tạo patch mới `patches/zca-js@2.4.0.patch` (chỉ giữ phần emit `"raw_frame"` trong `listen.js` / `listen.cjs` cho `phone-sync`).
- Kiểm tra toàn bộ unit test hiện có của `integrations/zalo-personal` và `apps/worker/__tests__/zalo-personal-*.test.ts`.

### 5.2. Mở rộng Payload & Listener (`integrations/zalo-personal/src/runtime/`)
- **`schema.ts`:** Mở rộng `zaloPersonalMessagePayloadSchema` với:
  - `threadType: z.enum(["user", "group"])`
  - `senderId: z.string()` (với Group là `data.uidFrom`, với User 1:1 là `threadId` hoặc `ownUserId`)
  - `mentions`, `quote` (optional schema)
  - Thêm `zaloPersonalGroupEventPayloadSchema` cho sự kiện `group_event` (`groupId`, `eventType`, `actorId`, `updateMembers`, `groupName`, `avt`, `ts`).
- **`payload.ts` (`toZaloPersonalPayload`):**
  - Chấp nhận `message.type === ThreadType.User || message.type === ThreadType.Group`.
  - Khi là `ThreadType.Group`: giữ `threadId` là `groupId` (`data.idTo`), `senderId` là `String(data.uidFrom ?? "")`, trích xuất `data.mentions` và `data.quote`.
  - Thêm `toZaloPersonalGroupEventPayload(event, ownUserId)` cho các loại `GroupEventType`: `JOIN`, `LEAVE`, `REMOVE_MEMBER`, `BLOCK_MEMBER`, `ADD_ADMIN`, `REMOVE_ADMIN`, `UPDATE`, `UPDATE_AVATAR`.
- **`listener.ts` & `apps/worker/src/zalo-personal/listener-supervisor.ts`:**
  - Lắng nghe `listener.on("group_event", ...)` và đẩy job mới hoặc job mở rộng vào hàng đợi worker để cập nhật tên/ảnh/thành viên `ChannelGroupMember` và ghi dòng tin nhắn hệ thống (`senderType: "system"`, `contentAttributes.groupEvent`) vào `Conversation` của nhóm (chỉ nếu nhóm đó đang được theo dõi).

### 5.3. Chuẩn hóa Định danh & Handler (`integrations/zalo-personal/src/handlers/`)
- Dùng helper `parseZaloThreadTarget(sourceId)`:
  - `"group:123456"` → `{ threadId: "123456", threadType: ThreadType.Group }`
  - `"987654"` → `{ threadId: "987654", threadType: ThreadType.User }`
- **`outgoing-message.ts`:**
  - `sendMessage` nhận `threadId` & `threadType` từ `parseZaloThreadTarget(contact.sourceId)`.
  - Hỗ trợ `contentAttributes.mentions` và `contentAttributes.quote` khi gọi `api.sendMessage({ msg, mentions, quote }, threadId, threadType)`.
  - Chia sẻ `upload-relay` (`file_done`) bình thường cho file/video/voice gửi vào nhóm.
- **`conversation.ts`:**
  - `sendTyping`: nếu là Group gọi `api.sendTypingEvent(threadId, ThreadType.Group)`; nếu là User gọi `api.sendTypingEvent(threadId, ThreadType.User, DestType.User)`.
- **`contact.ts`:**
  - `getProfile` rẽ nhánh nếu `sourceId.startsWith("group:")` → gọi `api.getGroupInfo(groupId)` (lấy `name`, `avt`/`fullAvt`) thay vì `api.getUserInfo`.
  - Bổ sung action nội bộ `listGroups` (`api.getAllGroups()` + batch `api.getGroupInfo`), `getGroupMembers` (`api.getGroupMembersInfo(memberIds)`).
- **`zaloPersonal-steps.ts` (Flow steps 1:1):**
  - Guard tại `zaloPersonalFriendRequest` và bước cập nhật contact trong `zaloPersonalFindUser`: nếu `contact.kind === "group"` (tức chạy trong ngữ cảnh hội thoại nhóm mà không truyền `userId` cụ thể) thì trả lỗi có kiểm soát thay vì gửi `sendFriendRequest` tới `group:<id>`.

---

## 6. Luồng Xử lý Tin nhắn đến, Nhóm Member Sync & AI `@mention`

### 6.1. Luồng Nhận Tin Nhắn Nhóm (`apps/worker/src/integration/handlers/received-message.ts`)
1. **Kiểm tra cấu hình kênh (`IntegrationZaloPersonal.groupReceiveMode`):**
   - `"off"` → bỏ qua tin nhắn nhóm ngay lập tức.
   - `"allowlist"` → kiểm tra `ChannelGroup` với `(inboxId, sourceId = groupId)` có `isAllowed === true` không; nếu chưa có/chưa bật thì bỏ qua.
   - `"all"` → tự động `upsert` `ChannelGroup` (gọi `getGroupInfo` có cache Redis TTL 15 phút nếu là nhóm mới hoặc thông tin quá cũ).
2. **Resolve Group Anchor & Conversation:**
   - Gọi `channelGroupService.ensureGroupConversation(...)`: tạo hoặc lấy `ChannelGroup`, đảm bảo tồn tại `Contact` (`kind = "group"`) + `ContactInbox` (`sourceId = "group:" + groupId`) + `Conversation` (`groupId`, `sourceId = "group:" + groupId`).
3. **Resolve Thành viên gửi (`ChannelGroupMember`):**
   - Nếu `!payload.fromSelf`: `upsertGroupMember` theo `(groupId, externalUserId = payload.senderId)`. Nếu thành viên mới hoặc chưa có avatar (`lastSeenAt` quá 24h hoặc mới tạo), gọi `api.getGroupMembersInfo([senderId])` (hoặc `getUserInfo` fallback, cache Redis để tránh rate limit Zalo) lấy `displayName` + `avatar` mới nhất, đồng thời tự khớp `linkedContactId` với `ContactInbox` 1:1 cùng `inboxId`.
4. **Lưu `Message` & Phát Realtime:**
   - Lưu `Message` vào DB với `contentAttributes = { groupSender, mentions, quote }` và phát sự kiện Realtime như bình thường để UI cập nhật ngay lập tức.

### 6.2. Cơ chế Lọc AI Agent & Automation (`apps/worker/src/integration/handlers/automated-response/`)
Khi `conversation.groupId !== null` (hội thoại nhóm):
1. **Xác định `groupAiTriggerMode` hiệu lực:** lấy từ `ChannelGroup.aiTriggerMode` (nếu khác mặc định) hoặc `IntegrationZaloPersonal.groupAiTriggerMode`.
2. **Đánh giá điều kiện kích hoạt (`shouldTriggerGroupAutomation`):**
   - `"off"` → dừng toàn bộ Keyword / Product Search / AI Agent / Default Reply (vẫn lưu tin nhắn bình thường).
   - `"mention_or_prefix"` *(mặc định)*:
     - **Điều kiện A (`@mention` chủ tài khoản):** kiểm tra `message.contentAttributes.mentions` có phần tử `uid === integrationZaloPersonal.zaloUserId` không.
     - **Điều kiện B (`tiền tố lệnh`):** kiểm tra `message.text?.trim()` có bắt đầu bằng một trong các tiền tố cấu hình (ví dụ `/ai `, `/bot `, `!bot `) không (không phân biệt hoa thường). Nếu có, cắt bỏ tiền tố khỏi text đưa vào AI/Keyword để câu lệnh tự nhiên hơn.
     - Nếu không thỏa A lẫn B → return ngay, không chạy AI/Flow, không ghi log lỗi.
   - `"all"` → chạy bình thường như 1:1.
3. **Định dạng lịch sử hội thoại cho AI Agent (`packages/ai` & `automated-response`):**
   - Khi đọc lịch sử tin nhắn của hội thoại nhóm để đưa vào LLM prompt, tiền xử lý message role `"user"` ở lớp context builder thành:
     `"[<groupSender.displayName>]: <message.text>"` (kèm tên người được quote nếu có).
   - Bổ sung system instruction tự động cho AI Agent khi đang ở chế độ Nhóm: *"Đây là nhóm chat nhiều người. Hãy trả lời thẳng câu hỏi bằng văn phong tự nhiên, KHÔNG tự thêm tiền tố `[Tên]:` vào đầu câu trả lời."*
   - Khi `runAgentReply` gửi phản hồi ra kênh Zalo nhóm: tự động đính kèm `quote` trỏ tới `triggerMessage` (để mọi người trong nhóm biết AI đang trả lời tin nhắn nào của ai) và tùy chọn `@mention` người hỏi ở đầu câu nếu có `groupSender.externalUserId`.

---

## 7. Public API (Agent-First Invariant 23), CLI/MCP & Giao diện Builder

### 7.1. Public API & Business Layer
Tuân thủ **Invariant 9** (`action | API handler → service → repository → DB`) và **Invariant 23** (mọi tính năng đều có public procedure trước UI):
- Service mới tại `packages/business/src/channel-group/` (`service.ts`, `index.ts`) + Repository tại `packages/database/src/repositories/channel-group/`.
- Các procedure công khai (`apps/builder/src/features/channel-groups/api/public.ts` & `integration-zalo-personal/api/public.ts`):
  - `channelGroups.list` / `channelGroups.get` — lấy danh sách nhóm và cấu hình của workspace/inbox.
  - `channelGroups.listMembers` — liệt kê thành viên nhóm (có phân trang/tìm kiếm, trạng thái `linkedContactId`).
  - `channelGroups.syncMembers` — đồng bộ danh sách nhóm & thành viên từ Zalo (`getAllGroups` / `getGroupInfo` / `getGroupMembersInfo`).
  - `channelGroups.updateSettings` — cập nhật `isAllowed`, `aiTriggerMode`, `aiTriggerPrefixes` cho 1 nhóm.
  - `channelGroups.promoteMemberToContact` — tạo `Contact` CRM từ 1 `ChannelGroupMember` (hoặc trả về `Contact` đã liên kết).
  - `zaloPersonal.updateGroupSettings` — cập nhật `groupReceiveMode`, `groupAiTriggerMode`, `groupAiTriggerPrefixes` ở cấp tài khoản Zalo.
  - Mở rộng `messages.send` (oRPC / `createMessageAction`): chấp nhận optional `mentions` và `quoteMessageId` khi gửi tin nhắn vào hội thoại nhóm.
- Chạy quy trình `cli-mcp-docs` để bảo đảm CLI (`apps/cli`) và MCP Server (`apps/mcp-server`) không xung đột tên lệnh và phản ánh đúng tài liệu.

### 7.2. Giao diện Builder (`apps/builder`)
1. **Danh sách hội thoại (`conversation-item.tsx`):**
   - Khi `conversation.group` tồn tại: hiển thị icon/badge Nhóm nhỏ bên cạnh tên nhóm; snippet dòng cuối hiển thị `Tên người gửi: nội dung` từ `lastMessage.contentAttributes.groupSender`.
   - Bộ lọc Inbox (`conversation-filter.tsx`): thêm bộ lọc nhanh `Tất cả` / `Tin nhắn 1:1` / `Nhóm chat`.
2. **Khung tin nhắn (`message-item.tsx`):**
   - Nếu tin nhắn có `contentAttributes.groupEvent` và `senderType === "system"`: hiển thị badge thông báo hệ thống căn giữa (ví dụ: *"Minh đã tham gia nhóm"*, *"Nhóm đã đổi tên thành Hỗ trợ VIP"*).
   - Nếu tin nhắn đến có `contentAttributes.groupSender`: hiển thị **avatar nhỏ + tên thành viên** phía trên bong bóng chat (bấm vào tên mở popover xem hồ sơ thành viên / nhảy tới chat 1:1 nếu có `linkedContactId` / nút "Lưu thành Contact").
   - Hiển thị khối Quote trích dẫn (nếu có `quote`) và highlight các `@Tên` từ `mentions`.
3. **Khung soạn thảo (`message-input.tsx`):**
   - Khi đang mở hội thoại Nhóm: gõ ký tự `@` mở popover chọn nhanh từ `ChannelGroupMember` (bao gồm `@Tất cả (All)` với `uid = "-1"`), tính đúng `{ pos, len, uid }` để gửi lên Zalo.
   - Hỗ trợ nút **"Trích dẫn (Reply)"** trên từng `MessageItem` trong nhóm để gắn `quote` vào tin nhắn gửi đi.
4. **Panel thông tin bên phải (`chat-panes.tsx` / `ChannelGroupInboxPanel`):**
   - Tự động chuyển sang giao diện **Thông tin Nhóm** khi `activeConversation.groupId` khác null:
     - Ảnh & tên nhóm, số lượng thành viên, nút **"Đồng bộ thành viên"**.
     - Cài đặt nhanh **Chế độ AI trong nhóm** (`Chỉ khi @mention / tiền tố`, `Luôn trả lời`, `Tắt AI`).
     - Tab **Thành viên**: danh sách có tìm kiếm, huy hiệu `Trưởng nhóm` / `Phó nhóm`, icon liên kết CRM (mở tab Contact 1:1 hoặc nút "Lưu thành Contact").
     - Giữ các block chung của hội thoại (Người phụ trách, Tag hội thoại / SLA nếu áp dụng, Bot Enable/Pause).
5. **Trang cài đặt kênh Zalo Personal (`features/integration-zalo-personal/`):**
   - Thêm cấu hình **Nhóm chat (Groups)** trên từng tài khoản Zalo đã quét QR: bật/tắt nhận tin nhóm (`Tất cả` / `Whitelist` / `Tắt`), danh sách tích chọn các nhóm khi ở chế độ Whitelist (nút tải danh sách nhóm), và danh sách tiền tố gọi AI mặc định (`/ai`, `/bot`, `!bot`).
6. **i18n (`Invariant 7`):** Mọi nhãn UI đi qua `useTranslations()` và khai báo khóa trong `apps/builder/messages/en.json` và `vi.json` (và kiểm tra tính đồng bộ locale).

---

## 8. Chiến lược Kiểm thử & Triển khai An toàn

1. **Unit & Integration Tests:**
   - `packages/database/__tests__`: test `workspace-purge-coverage`, `purge-fk-indexes`, `schema-default-parity`, và test repository `ChannelGroup`/`ChannelGroupMember` + `ContactRepository` loại trừ `kind = "group"`.
   - `integrations/zalo-personal/__tests__`: test parser `toZaloPersonalPayload` cho `ThreadType.Group`, `mentions`, `quote`, `group_event`, và `outgoing-message` gửi `ThreadType.Group` + `sendTypingEvent`.
   - `apps/worker/__tests__`: test `received-message` (resolve Group + Member + auto-link 1:1 Contact), test `automated-response` (chặn tin nhóm thường, chỉ chạy khi `@mention` `ownUserId` hoặc khớp tiền tố).
   - `apps/builder/__tests__`: test public/private oRPC endpoints (`channelGroups.*`), `edge-instrumentation-graph.test.ts` (Invariant 25).
2. **Thứ tự Deploy (Production):**
   - Bước 1: Duyệt & chạy SQL migration (tạo enum/bảng `ChannelGroup`, `ChannelGroupMember`, cột `Contact.kind`, `Conversation.groupId`, cột trên `IntegrationZaloPersonal`).
   - Bước 2: Build & deploy `worker` (chạy `zca-js 2.4.0` listener + queue handlers).
   - Bước 3: Build & deploy `builder` (UI + API mới).
3. **Rủi ro & Cách giảm thiểu:**
   - *Rate-limit khi sync thành viên nhóm lớn:* Zalo `getGroupMembersInfo` giới hạn số lượng UID mỗi lần gọi — luôn batch (tối đa 50 UID/request) và cache profile member trong Redis tối thiểu 6–24 giờ, chỉ gọi khi thành viên nhắn tin hoặc người dùng bấm đồng bộ thủ công.
   - *Tin nhắn lặp (echo):* Tận dụng cơ chế `own:<msgId>` + `isEchoOfOwnSend` có sẵn trong `integrations/zalo-personal` cho cả tin nhắn gửi vào Group.
   - *Giữ tương thích ngược với hội thoại 1:1 hiện có:* Mọi dữ liệu cũ mặc định `Contact.kind = "contact"` và `Conversation.groupId = NULL`, không ảnh hưởng luồng chat 1:1 đang chạy.
