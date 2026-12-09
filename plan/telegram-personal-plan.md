# Telegram Personal (`telegramPersonal`) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Xây dựng kênh **`telegramPersonal`** tích hợp tài khoản Telegram cá nhân thông qua MTProto Client API (không tốn phí thuê bao Telegram Business), hỗ trợ đăng nhập **QR + 2FA (Cloud Password)**, **đồng bộ toàn bộ danh bạ (`contacts.getContacts`)**, **đồng bộ lịch sử chat 1:1 (`messages.getDialogs` + `messages.getHistory`)**, **nghe/gửi tin nhắn + media + sticker + echo** theo thời gian thực, và **Group chat đa thành viên** tái sử dụng hạ tầng `ChannelGroup` / `ChannelGroupMember` vừa triển khai.

**Architecture:** Tái sử dụng triệt để khung kiến trúc kênh cá nhân đã chứng minh trên `zaloPersonal` ([integrations/zalo-personal](file:///home/thinhpxp/Documents/chatbotx/integrations/zalo-personal) + [apps/worker/src/zalo-personal](file:///home/thinhpxp/Documents/chatbotx/apps/worker/src/zalo-personal)): `ListenerSupervisor` dùng Redis lease đảm bảo mỗi tài khoản chạy 1 kết nối persistent duy nhất trong `apps/worker`, session MTProto (`StringSession`) và proxy riêng (`HTTP CONNECT` / `SOCKS5`) được mã hóa AES-GCM trong `IntegrationTelegramPersonal.auth`, `CoexistSyncRun` (`mode: "listener"`) điều phối đồng bộ lịch sử 1:1 và quét danh bạ, và `ChannelGroup` / `ChannelGroupMember` quản lý nhóm chat + AI `@mention`/tiền tố.

**Tech Stack:** TypeScript 5, `@mtcute/node` + `@mtcute/core` (`MemoryStorage` + `importSession`/`exportSession`, `HttpProxyTcpTransport`/`SocksProxyTcpTransport`), `qrcode`, Drizzle ORM + PostgreSQL, BullMQ (`apps/worker`), Redis, oRPC + OpenAPI + Next.js 16 + React 19 + TanStack Query (`apps/builder`), Vitest + Ultracite.

**Tham chiếu kỹ thuật:**
- Quy trình thêm kênh: [.agents/skills/integration-channel/SKILL.md](file:///home/thinhpxp/Documents/chatbotx/.agents/skills/integration-channel/SKILL.md)
- Tài liệu kênh cá nhân mẫu: [docs/zalo-personal.md](file:///home/thinhpxp/Documents/chatbotx/docs/zalo-personal.md)
- Thiết kế Group Method B: [plan/zalo-personal-group-method-b-plan.md](file:///home/thinhpxp/Documents/chatbotx/plan/zalo-personal-group-method-b-plan.md)
- Kiểm chứng hành vi thực tế từ client Telegram Desktop (`org.telegram.desktop` v7.4.4 trên máy trạm) & thư viện `@mtcute/node`.

---

## 1. Kết quả khảo sát kỹ thuật (Telegram Desktop + `@mtcute/node` + Codebase ChatbotX)

### 1.1. Những điểm đặc thù của MTProto (học từ Telegram Desktop v7.4.4 & Client API)
Khác với Telegram Bot API (`integrations/telegram`), MTProto User API vận hành giống ứng dụng Telegram Desktop:

1. **Đăng nhập QR + Xử lý chuyển DC + 2FA Cloud Password (`SRP-6a`):**
   - Server sinh token tạm (`auth.exportLoginToken`, TTL ~30 giây) → encode base64url thành deep link `tg://login?token=...` → tự động xoay vòng token mới mỗi ~30s cho tới khi người dùng quét trên mobile (*Settings → Devices → Link Desktop Device*).
   - **DC Migration (`auth.LoginTokenMigrateTo`):** Nếu tài khoản thuộc Data Center khác với DC kết nối ban đầu, client phải kết nối sang DC đích và gọi `auth.importLoginToken`.
   - **2FA (`SESSION_PASSWORD_NEEDED`):** Rất nhiều tài khoản Telegram bật mật khẩu đám mây 2 lớp. Telegram yêu cầu lấy salt (`account.getPassword`) và xác thực `SRP-6a` (`auth.checkPassword`). Không giống Zalo chỉ quét QR là xong, luồng QR của `telegramPersonal` **bắt buộc có trạng thái `password_required`** để UI hiển thị form nhập mật khẩu 2FA (kèm `passwordHint`) gửi về worker đang giữ phiên đăng nhập.
2. **Bắt buộc lưu & giải quyết `access_hash` của Peer:**
   - Trong Bot API chỉ cần `chat_id` là nhắn được. Trong MTProto, mọi thao tác tới `User`, `Channel` (Supergroup) hay file media đều cần cặp `(id, access_hash)` (gắn với chính session/tài khoản đang đăng nhập).
   - Khi worker dùng `MemoryStorage` + `StringSession` trong Docker container stateless, mỗi lần container khởi động lại sẽ mất cache `access_hash` trong RAM nếu không bổ sung nguồn khôi phục.
   - **Giải pháp:**
     - Khi listener khởi động, gọi `contacts.getContacts` + `messages.getDialogs` (page đầu) để nạp sẵn cache peer vào `MemoryStorage`.
     - Lưu `accessHash` trong `ChannelGroup.metadata` (cho supergroup) và trong `ContactInbox` / cache Redis `tg-personal:peer:<integrationId>:<peerId>` (TTL dài) hoặc resolve fallback theo `username` / `getDialogs`.
3. **Phân biệt 4 loại Chat của Telegram (vẫn nhận thông báo từ Bot & Broadcast Channel có kiểm soát):**
   - `User` (chat 1:1 với người dùng, bot khác, hoặc service `777000` Telegram Notifications): **nhận toàn bộ** làm 1:1 DM (`incomingMessage`) để không bỏ lỡ OTP/thông báo từ bot; chỉ **bỏ qua** `self` (*Saved Messages*). Thêm tùy chọn `aiRepliesToBots` (mặc định `false`) trên `IntegrationTelegramPersonal` để nhân viên vẫn nhận thông báo bình thường mà AI Agent không tự trả lời qua lại thành vòng lặp với bot khác.
   - `Chat` (Basic Group cũ): `peerType = "chat"`, nhận vào `ChannelGroup` (`metadata.chatKind = "group"`).
   - `Channel` với `isMegagroup = true` (Supergroup / Forum Group): `peerType = "channel"`, nhận vào `ChannelGroup` (`metadata.chatKind = "supergroup"`, giữ `accessHash`, hỗ trợ `replyTo` / Forum topic `topMsgId`).
   - `Channel` với `isBroadcast = true` (Kênh phát tin / Channel thông báo): **vẫn nhận bài đăng/thông báo** qua `ChannelGroup` (`metadata.chatKind = "channel"`, `canSend` dựa theo quyền admin đăng bài của tài khoản), đi qua công tắc `groupReceiveMode` (`all` | `allowlist` | `off`) và `isAllowed` từng kênh để admin chủ động bật/tắt kênh muốn theo dõi mà vẫn nhận thông báo mới; không kích hoạt AI auto-reply cho channel phát tin một chiều.
4. **3 định dạng Sticker trên Telegram & cách hiển thị trên trình duyệt:**
   - **Static `.webp` (`image/webp`):** tải qua `downloadAsBuffer` → `storeIncomingImage(..., profile: "original")` → `fileType: "image"` (giữ nền trong suốt).
   - **Video sticker `.webm` (`video/webm`):** tải qua `downloadAsBuffer` → upload S3 → `fileType: "gif"`, `mimeType: "video/webm"`. Component [message-item.tsx](file:///home/thinhpxp/Documents/chatbotx/apps/builder/src/features/messages/components/message-item.tsx#L823-L845) **đã hỗ trợ sẵn** phát `<video autoPlay loop muted playsInline>` cho `fileType === "gif"` có `mimeType.startsWith("video/")`.
   - **Animated Lottie `.tgs` (`application/x-tgsticker` — gzip JSON):** trình duyệt không render được `.tgs` trong thẻ `<img>` hay `<video>`. Với giai đoạn MVP ổn định & nhẹ bundle, tải **thumbnail tĩnh WebP/PNG** đi kèm document sticker (`sticker.thumbnails` → `profile: "original"`, `fileType: "image"`) để hiển thị ngay hình sticker sạch đẹp trong inbox (nếu không có thumb mới fallback `[sticker]`). *(Ghi nhận mở rộng Phase sau: lưu `.tgs` gốc + gắn Lottie player nhẹ nếu cần chạy vector animation cho `.tgs`).*
5. **Cảnh báo đóng gói Docker & `tsdown` (`apps/worker`):**
   - [apps/worker/docker/Dockerfile](file:///home/thinhpxp/Documents/chatbotx/apps/worker/docker/Dockerfile#L45-L53) đóng gói `worker` bằng `tsdown` thành file `.mjs` và chỉ `npm install` thêm đúng `sharp` & `undici` trong stage `release`.
   - `@mtcute/node` mặc định hỗ trợ SQLite qua `better-sqlite3` (native `.node` addon) và WASM crypto (`@mtcute/wasm`). Nếu code worker kéo trực tiếp `better-sqlite3` vào bundle hoặc `import()` động, build/runtime Docker sẽ lỗi (`no-dynamic-import.md` + thiếu native binding).
   - **Bắt buộc làm Spike ở Task 1:** dùng `@mtcute/core` + transport TCP/Proxy từ `@mtcute/node` với `MemoryStorage` + `importSession`/`exportSession` (hoặc cấu hình `neverBundle` / tách riêng adapter), kiểm tra `pnpm --filter worker build` và xác nhận chạy sạch trong container không cần `better-sqlite3`.
6. **Chống spam & `FloodWaitError`:**
   - MTProto trả về `FloodWaitError` (`seconds`) khi gọi `getContacts`, `getHistory`, `getChatMembers`, hoặc gửi tin quá nhanh.
   - Mọi batch sync (`syncContacts`, `historySync`, `syncGroups`) phải có delay giữa các page (`p-limit = 1` per account), tự sleep khi `seconds <= 30s` hoặc park/fail mềm kèm thời gian retry khi `seconds > 30s`; tuyệt đối không để BullMQ retry dồn dập làm nặng thêm `FloodWait` hoặc dính `PEER_FLOOD` (hạn chế nhắn người lạ).

---

## 2. Ràng buộc & Bất biến hệ thống (Global Constraints)

- **Agent-first (Invariant 23):** Mọi thao tác mới (QR start/status/2FA/cancel, reconnect, proxy, sync contacts, sync history, group settings/sync) đều phải có public oRPC procedure trong `features/integration-telegram-personal/api/public.ts` trước khi làm UI; UI và Public API gọi cùng service ở `packages/business`. Kết thúc cập nhật theo skill `cli-mcp-docs`.
- **Data Access (Invariant 9):** Code ở `apps/*` và `integrations/*` tuyệt đối không import `db` trực tiếp; chuỗi chuẩn: `action | API handler → service → repository → DB`.
- **Migration Safety:** Tuyệt đối **không tự chạy `db:migrate`**. Sinh migration bằng `pnpm --filter @chatbotx.io/database make:migration <name>`, kiểm tra SQL, chạy test database check drift (`db:check-drift`) và chờ user duyệt trước khi apply.
- **Database Relations & Purge (Invariants 2 & 24):** `IntegrationTelegramPersonal` phải import và spread vào `packages/database/src/relations/index.ts`; mọi FK có index; đăng ký purge theo `workspace-purge`.
- **No dynamic `import()`:** Áp dụng cho `packages/*`, `integrations/*`, `apps/worker`, `apps/cli`, `apps/mcp-server` (`.agents/rules/no-dynamic-import.md`).
- **Node-only separation (Invariant 25):** Các hàm test proxy / MTProto client dùng Node `net`/`tls`/`wasm` **không** được kéo vào router graph của Edge instrumentation (`edge-instrumentation-graph.test.ts` — đặt vào subpath `./proxy-check` hoặc `./runtime` giống `zaloPersonal`).
- **Authorization backup (Invariant 26):** Khi đăng nhập QR+2FA thành công và có `AuthValue`, bắt buộc gọi `userService.recordConnectionAuthorization` (lưu session, **không** lưu proxy URL).
- **i18n (Invariant 7):** Mọi chuỗi UI qua `useTranslations()`, cập nhật đủ `apps/builder/messages/en.json`, `vi.json` và các locale (kiểm bằng `pnpm --filter builder i18n:check`).
- **Structured logging (Invariant 20):** Log qua pino (`{ err: error }`), tuyệt đối không dùng `console` và tuyệt đối **không** log mật khẩu 2FA, session string, hay proxy URL chứa credentials.
- **Typecheck & Lint:** Không chạy `pnpm turbo check-types` trần; dùng `pnpm check-types` hoặc lọc từng workspace (`NODE_OPTIONS="--max-old-space-size=4096" pnpm --filter worker check-types`).

---

## 3. Thiết kế kiến trúc dữ liệu & Luồng nghiệp vụ

### 3.1. Bảng mới, `PlatformCredential` (Cấu hình qua UI) & Mở rộng Schema DB
1. **Enum `channelTypes` ([packages/utils/src/channel.ts](file:///home/thinhpxp/Documents/chatbotx/packages/utils/src/channel.ts)):**
   - Thêm `"telegramPersonal"` (đặt ngay sau `"telegram"`, `order: 6.5`, `creatable: true`, `manageable: true`, **`requiresCredential: true`**).
   - **Cấu hình `apiId` / `apiHash` qua UI (không cần chỉnh `.env`):**
     - Thêm `"telegramPersonal"` vào `credentialTypes` ([packages/database/src/partials/credential.ts](file:///home/thinhpxp/Documents/chatbotx/packages/database/src/partials/credential.ts)) với `telegramPersonalCredentialSchema` (`apiId: z.coerce.number().int().positive()`, `apiHash: z.string().trim().min(1)`), `telegramPersonalCredentialPublicSchema` (`apiId: true`), và `telegramPersonalCredentialUpdateSchema`.
     - Admin / Reseller nhập trực tiếp `API ID` và `API Hash` trên giao diện `/admin/platform-credentials` (hoặc `/manage/platform-credentials`). `apiHash` được mã hóa AES-GCM trong DB `PlatformCredential`; worker tự giải mã qua `platformCredentialService` (chỉ fallback sang env `TELEGRAM_PERSONAL_API_ID`/`HASH` nếu có cấu hình dự phòng).
   - Thêm `"telegramPersonal"` vào `coexistChannels` (tái sử dụng `CoexistSyncRun` `type = "coexist"` với `strategy: "listener"` cho đồng bộ lịch sử 1:1).
   - Thêm `"telegramPersonalUserId"` vào `contactIdentifierFilterFields` ([packages/utils/src/contact-identifier.ts](file:///home/thinhpxp/Documents/chatbotx/packages/utils/src/contact-identifier.ts)) để lọc contact theo Telegram User ID.
   - Bổ sung vào `integrationTypes` ([packages/database/src/partials/integration.ts](file:///home/thinhpxp/Documents/chatbotx/packages/database/src/partials/integration.ts)).

2. **Bảng `IntegrationTelegramPersonal` ([packages/database/src/schema/integration-telegram-personal.ts](file:///home/thinhpxp/Documents/chatbotx/packages/database/src/schema/integration-telegram-personal.ts)):**
   - Cột chính (song song `IntegrationZaloPersonal`):
     - `id`, `createdAt`, `updatedAt` (`sharedColumns`)
     - `auth`: `jsonb` (`{ authType: "custom", telegramUserId, session (AES-GCM), proxy? (AES-GCM) }`)
     - `telegramUserId`: `text().notNull()` — Unique index `IntegrationTelegramPersonal_telegramUserId_key` (1 tài khoản Telegram cá nhân thuộc 1 workspace)
     - `username`: `text()` (ví dụ `@thinhpxp`)
     - `name`: `text().notNull()`
     - `avatar`: `text()`
     - `phoneNumber`: `text()`
     - `lastError`: `text()` (`"session_expired" | "session_revoked" | "proxy_unreachable" | "flood_wait"`)
     - `lastConnectedAt`: `timestamp`
     - `contactsLastSyncedAt`: `timestamp`
     - `contactsSyncedCount`: `integer().notNull().default(0)`
     - `coexistEnabled`: `boolean().notNull().default(false)`
     - `coexistAiReadsSyncedHistory`: `boolean().notNull().default(false)`
     - `aiRepliesToBots`: `boolean().notNull().default(false)` (vẫn nhận tin nhắn/thông báo từ bot & `777000`, mặc định không để AI tự reply lại bot)
     - `groupReceiveMode`: `groupReceiveMode().notNull().default("all")`
     - `groupAiTriggerMode`: `groupAiTriggerMode().notNull().default("mention_or_prefix")`
     - `groupAiTriggerPrefixes`: `jsonb().$type<string[]>().notNull().default([...DEFAULT_GROUP_AI_TRIGGER_PREFIXES])`
     - `workspaceId` FK (`onDelete: "cascade"`, index)
     - `inboxId` FK (`onDelete: "cascade"`, unique index)

3. **Tái sử dụng bảng `ChannelGroup` & `ChannelGroupMember`:**
   - Không cần tạo bảng mới cho Group hay Broadcast Channel Telegram!
   - `ChannelGroup.channel = "telegramPersonal"`, `sourceId = "<peerId>"` (`"-100<channelId>"` cho supergroup & broadcast channel, `"-<chatId>"` cho basic group), và lưu `{ chatKind: "group" | "supergroup" | "channel", accessHash?: string, username?: string, isForum?: boolean, readOnly?: boolean }` trong `ChannelGroup.metadata`.
   - `ChannelGroupMember.externalUserId = "<telegramUserId>"` → tự động nối `linkedContactId` với `ContactInbox.sourceId` 1:1.

### 3.2. Luồng QR + 2FA (Cloud Password)
```
Builder UI                   Redis State                     Worker (low queue: telegramPersonalQrLogin)
    │                             │                                         │
    ├─ startQrLogin ─────────────▶├─ create (status: "pending") ───────────▶│
    │                             │                                         ├─ init @mtcute MemoryStorage (+ proxy)
    │                             │                                         ├─ signInQr({ onUrlUpdated, onQrScanned, password })
    │◀─ poll getQrLogin (2s) ─────┤◀─ status: "qr", qrImage (30s xoay) ─────┤
    │   [hiển thị QR PNG]         │                                         │
    │   (user quét bằng phone)    │◀─ status: "scanned" ────────────────────┤
    │                             │                                         │
    │   [Nếu có 2FA Password]:    │◀─ status: "password_required", hint ────┤ (đợi key telegram-personal:qr-2fa:<id>)
    ├─ hiện input 2FA + hint      │                                         │
    ├─ submitQrPassword(pw) ─────▶├─ lưu encrypted pw (TTL 60s) ───────────▶├─ take(2fa key) → SRP auth.checkPassword
    │                             │                                         │
    │   [Nếu sai MK]:             │◀─ passwordAttempt + errorCode? ─────────┤ (cho phép nhập lại tối đa 3 lần)
    │   [Nếu đúng / không 2FA]:   │                                         ├─ exportSession() → encrypt AES-GCM
    │                             │                                         ├─ upsert Inbox + IntegrationTelegramPersonal + Connection
    │◀─ status: "connected" ──────┤◀─ status: "connected", inboxId ─────────┤─ recordConnectionAuthorization()
```

### 3.3. Luồng Đồng bộ Danh bạ (`contacts.getContacts`)
- **Trigger:**
  1. Tự động chạy hoặc gợi ý người dùng nhấn **"Sync contacts"** ngay sau khi kết nối thành công (giống sync-offer dialog của `zaloPersonal`).
  2. Nút **"Sync contacts"** ở màn hình quản lý tài khoản + Public API `telegramPersonal.syncContacts` (`POST /v1/telegram-personal/accounts/{id}/sync-contacts`).
- **Cơ chế thực thi trên Worker:**
  - Enqueue job `LowJobAction.telegramPersonalSyncContacts` (hoặc chạy trực tiếp trên `ListenerSupervisor` thông qua Redis/BullMQ queue với `api` sẵn hoặc HTTP/MTProto lock để không xung đột socket). **Khuyên dùng:** chạy thông qua **listener handle** (hoặc ngắn gọn trên MTProto `api` — lưu ý trong Telegram MTProto, **2 kết nối cùng 1 `authKeyId` không đá nhau như Zalo Web**, miễn session đã được đăng ký, nhưng chạy tuần tự trên chính client đang giữ bởi `ListenerSupervisor` giúp **tận dụng TCP connection đã mở, giảm 0 chi phí handshake & dùng chung `FloodWait` queue**!).
  - Gọi `client.getContacts()` (`contacts.getContacts`), bỏ qua `self` và tài khoản đã xóa (`isDeleted`).
  - Mỗi contact tạo/cập nhật theo batch (50–100 dòng/batch qua `contactService` / `bulkImportContacts`):
    - `sourceId`: `String(user.id)`
    - `firstName`, `lastName`, `phoneNumber` (chỉ điền nếu Telegram trả `phone` hợp lệ dạng E.164 `+<digits>`), lưu `username` & `accessHash` vào metadata/cache.
    - Xếp lịch `updateContactAvatar` (low bulk priority) hoặc tải avatar đại diện cho contact mới (giới hạn tốc độ để tránh `FloodWait`).
  - Lưu `contactsLastSyncedAt` & `contactsSyncedCount` lên `IntegrationTelegramPersonal` và phát realtime/trả trạng thái cho UI.

### 3.4. Luồng Đồng bộ Lịch sử Chat 1:1 (`CoexistSyncRun`)
- Re-use 100% bảng `CoexistSyncRun` (`channel: "telegramPersonal"`, `type: "coexist"`, `strategy: "listener"`):
  - `ListenerSupervisor` pick `findClaimableRunsForIntegrations` cho `telegramPersonal`.
  - Dùng `client.iterDialogs()` lọc `dialog.chat.type === "user"` (bỏ `self`, bot nếu cấu hình bỏ hoặc giữ tùy option, service `777000`).
  - Trong cửa sổ thời gian (mặc định 90 ngày gần nhất hoặc theo cấu hình `syncWindowDays`), duyệt `client.iterHistory(dialog.chat, { limit: 100 })` mới → cũ cho tới mốc thời gian cắt.
  - Ghi bằng `bulkImportContacts` + `bulkImportMessages` + `applyCoexistActivityUpdates` (tái sử dụng từ `apps/worker/src/integration/handlers/coexist/bulk-historical-import.ts` — không kích hoạt Flow/Keyword/AI/Notification, tôn trọng `coexistAiReadsSyncedHistory`).
  - Media/sticker trong lịch sử: tải qua chính client MTProto (giới hạn `MEDIA_CONCURRENCY = 2..3` để tránh `FloodWait` download DC, max 25 MB).

### 3.5. Luồng Nghe/Gửi Tin nhắn, Sticker, Media & Group Chat
- **Inbound (`incomingMessage` / `incomingMessageEcho`):**
  - `fromSelf = msg.isOutgoing`:
    - Check `isOwnSendEcho` (`ownSendKey` Redis 10 phút) + deduplicate `sourceId = "<chatKey>:<msgId>"` (`msg.id` của Telegram chỉ unique theo chat chứ không unique toàn cầu như Zalo `msgId`! **CỰC KỲ QUAN TRỌNG:** với Private Chat / Basic Group, `msg.id` là auto-increment riêng trên từng account, còn với Supergroup `msg.id` riêng theo từng channel! Nên `sourceId` cho `telegramPersonal` **bắt buộc** dạng `"<threadSourceId>:<msgId>"`, hoặc kết hợp `peerId:msgId` để không bao giờ bị đụng `sourceId` giữa 2 cuộc trò chuyện khác nhau!).
    - Nếu `msg.isOutgoing` là tin nhắn chủ nick tự nhắn trên app Telegram → đẩy sang queue `incomingMessageEcho` (low priority).
  - **Loại tin nhắn hỗ trợ:** Text (giữ entities `@mention`), Photo, GIF/Animation (`video/mp4`), Video, Video Note, Voice (`ogg/opus`), Audio, Document/File, Location/Venue, Contact Card, **Sticker** (`.webp` image, `.webm` animated video sticker, `.tgs` lấy thumbnail WebP/PNG), Quote (`replyToMessage`), Media Album (`groupedId` — gom hoặc lưu từng message kèm caption).
- **Group Chat (Method B):**
  - Cập nhật `group-inbound` & `group-trigger`: khi `chat` là Basic Group hoặc Megagroup Supergroup:
    - Kiểm tra `ChannelGroup` (`groupReceiveMode`: `all` | `allowlist` | `off`), tự upsert nhóm nếu chế độ `all`, tôn trọng `isAllowed`.
    - Upsert `ChannelGroupMember` từ thông tin `msg.sender` (tự link `linkedContactId` nếu UID trùng contact 1:1).
    - Gắn `contentAttributes.groupSender`, `mentions` (kiểm tra `@ownUsername` hoặc `mention` vào `ownUserId` để bật AI Trigger Mode `mention_or_prefix`!), `quote`.
    - Đồng bộ danh sách nhóm & thành viên (`syncLiveGroups`, `syncGroupMembers` gọi `client.iterDialogs` lọc group/supergroup và `client.getChatMembers`).
- **Outbound (`sendMessage` / `sendFlowStep`):**
  - Gửi Text (tách đoạn ≤ 4096 ký tự theo giới hạn Telegram), Album ảnh (`sendMediaGroup` tối đa 10 ảnh), GIF, Video, Audio, File, Voice, `replyTo` (Quote), `@mention` (`@username` hoặc `text_mention`), `typing` indicator (`setTyping`).
  - Xử lý `FloodWaitError` → map về `ChannelError` (`RATE_LIMITED` + `retryAfterMs`).

---

## 4. Lộ trình triển khai theo Giai đoạn (Phases & Bite-Sized Tasks)

| Phase | Phạm vi | Packages / Apps chạm tới |
|---|---|---|
| **Phase 0** | Spike kỹ thuật `@mtcute/node` + `MemoryStorage` + Proxy + bundle `tsdown` (`worker`) | `pnpm-workspace.yaml`, `apps/worker/docker/`, thử nghiệm bundle |
| **Phase 1** | Xây dựng package `@chatbotx.io/integration-telegram-personal` (MTProto client, proxy, QR+2FA, listener, parser tin nhắn/sticker/media/group/contact sync, send) | `integrations/telegram-personal/` |
| **Phase 2** | Schema DB (`IntegrationTelegramPersonal`, enums `channelTypes` / `coexistChannels`), `relations`, `workspace-purge`, migration SQL & schema drift test | `packages/database/`, `packages/utils/` |
| **Phase 3** | Sửa toàn bộ `Record<ChannelType, ...>`, thêm QR+2FA Redis store, `IntegrationTelegramPersonalService`, wiring `ChannelGroup` & `Coexist` & `FlowPolicy` | `packages/utils/`, `packages/flow-config/`, `packages/sdk/`, `packages/connections/`, `packages/channel-registry/`, `packages/worker-config/`, `packages/business/` |
| **Phase 4** | Worker: `TelegramPersonalListenerSupervisor`, `qr-login` (có 2FA), `sync-contacts` (`getContacts`), `history-sync` (1:1), `group-inbound`, `group-event`, `step` & `received-message` | `apps/worker/` |
| **Phase 5** | Public & Private oRPC APIs (`telegramPersonal.*`, `channelGroups.*`), Server Actions, kiểm tra Edge instrumentation & `cli-mcp-docs` | `apps/builder/src/features/integration-telegram-personal/`, `routers/` |
| **Phase 6** | Builder UI (Connect QR + bước 2FA, Proxy Dialog, Sync Contacts button/dialog, History Sync Dialog, Group Chat Settings & Inbox panel) + i18n (`en.json`, `vi.json`, locales) | `apps/builder/`, `apps/builder/messages/` |
| **Phase 7** | Kiểm thử toàn diện (`pnpm lint`, `pnpm check-types`, unit/integration/DB tests), Docker build & kiểm tra container `worker` / `builder` | Toàn repo |

---

## Phase 0: Technical Spike (`@mtcute/node` & Docker/tsdown Compatibility)

### Task 1: Xác minh `@mtcute/node` với `MemoryStorage`, Proxy và `tsdown` bundler của `apps/worker`

**Files:**
- Modify: `pnpm-workspace.yaml` (thêm catalog `@mtcute/core`, `@mtcute/node`, `@mtcute/wasm` và `qrcode` / `@types/qrcode` nếu chưa có)
- Verify: `apps/worker/package.json`, `apps/worker/tsdown.config.ts` (hoặc cấu hình build `worker`)

**Interfaces:**
- Produces: Xác nhận phiên bản `@mtcute/*` build qua `pnpm --filter worker build` thành công, không kéo `better-sqlite3` native `.node` vào runtime, load được `@mtcute/wasm`, và `HttpProxyTcpTransport` / `SocksProxyTcpTransport` khởi tạo được bình thường.

- [ ] **Step 1: Kiểm tra phiên bản `@mtcute/node` mới nhất tương thích Node >= 22/24 và kiểm tra cây dependency (`better-sqlite3`, `@mtcute/wasm`)**
  - Kiểm tra `pnpm view @mtcute/node dependencies peerDependencies`.
  - Nếu `@mtcute/node` đặt `better-sqlite3` là optional hoặc direct dependency nhưng export tách được `TcpTransport`/`HttpProxyTcpTransport`/`SocksProxyTcpTransport`, test xem `tsdown` xử lý thế nào khi chỉ dùng `MemoryStorage` (từ `@mtcute/core`).
- [ ] **Step 2: Kiểm tra cài đặt & chạy smoke build thử `apps/worker`**
  - Run: `pnpm --filter worker build` (kiểm tra `apps/worker/dist/` có copy kèm `.wasm` hay cần inline/copy giống `zproto-wasm.ts` hoặc cập nhật `apps/worker/docker/Dockerfile`).
  - Ghi rõ kết quả vào cấu hình `tsdown` / `Dockerfile` nếu cần copy file `.wasm`.
- [ ] **Step 3: Khai báo nguồn `PlatformCredential` (`apiId` + `apiHash`) & fallback env tùy chọn**
  - Đăng ký `TELEGRAM_PERSONAL_API_ID` / `TELEGRAM_PERSONAL_API_HASH` là optional fallback ở `apps/worker/src/env.ts` (ưu tiên đọc từ bảng `PlatformCredential` cấu hình qua UI ở Phase 2/6).

---

## Phase 1: Package `@chatbotx.io/integration-telegram-personal`

### Task 2: Khởi tạo cấu trúc package & Schema

**Files:**
- Create: `integrations/telegram-personal/package.json`
- Create: `integrations/telegram-personal/tsconfig.json`
- Create: `integrations/telegram-personal/src/index.ts`
- Create: `integrations/telegram-personal/src/schema.ts`
- Create: `integrations/telegram-personal/src/integration.ts`

**Interfaces:**
- Produces:
  - `telegramPersonalAuthSchema` (`{ authType: "custom", telegramUserId, session (EncryptedData), proxy?: EncryptedData }`)
  - `telegramPersonalSessionSchema` (`{ stringSession: string, apiId?: number }`)
  - `telegramPersonalMessagePayloadSchema` (gồm `threadType: "user" | "group"`, `peerType: "user" | "chat" | "channel"`, `accessHash?: string`, `msgId`, `threadId`, `senderId`, `senderAccessHash?`, `fromSelf`, `senderName`, `senderUsername?`, `ts`, `msgKind`, `text?`, `entities?`, `media?`, `sticker?`, `quote?`, `groupedId?`)
  - `telegramPersonalGroupEventPayloadSchema` (`join` | `leave` | `remove_member` | `update` | `update_avatar` | `migrate`)

- [ ] **Step 1: Tạo `package.json`, `tsconfig.json` (theo đúng cấu trúc `integrations/zalo-personal`)**
  - Exports: `"."`, `"./schema"`, `"./runtime"`, `"./proxy-check"`.
  - Chạy `CI=true pnpm install --no-frozen-lockfile` để link workspace package.
- [ ] **Step 2: Viết `src/schema.ts` với đầy đủ Zod schema**
  - Lưu ý tuyệt đối không import `@chatbotx.io/encryption` bằng value ở `schema.ts` (tuân thủ pattern `storedBlobSchema` trong [integrations/zalo-personal/src/schema.ts](file:///home/thinhpxp/Documents/chatbotx/integrations/zalo-personal/src/schema.ts#L5-L18) để tránh kéo native/encryption vào registry).
- [ ] **Step 3: Viết test schema cho `schema.test.ts` và chạy `vitest`**

---

### Task 3: Mã hóa Session/Proxy, Error Mapper & Proxy Checker (Node-only `./proxy-check`)

**Files:**
- Create: `integrations/telegram-personal/src/lib/logger.ts`
- Create: `integrations/telegram-personal/src/lib/session.ts`
- Create: `integrations/telegram-personal/src/lib/proxy.ts`
- Create: `integrations/telegram-personal/src/lib/proxy-check.ts`
- Create: `integrations/telegram-personal/src/lib/error-mapper.ts`
- Create: `integrations/telegram-personal/src/lib/own-sends.ts`
- Create: `integrations/telegram-personal/src/lib/thread-target.ts`
- Test: `integrations/telegram-personal/__tests__/proxy.test.ts`

**Interfaces:**
- Produces:
  - `encryptTelegramSession` / `readTelegramSession` (AES-GCM với AAD `telegramPersonal:${telegramUserId}`)
  - `encryptTelegramProxy` / `readTelegramProxyUrl` (AAD `telegramPersonal:proxy:${telegramUserId}`; hỗ trợ `http://`, `https://`, `socks5://`, `socks4://`)
  - `buildTelegramTransport(proxyUrl)` → trả về `HttpProxyTcpTransport` | `SocksProxyTcpTransport` | `TcpTransport`
  - `testTelegramProxy(url)` → kiểm tra SSRF (`checkSsrfSafety`), test TCP/CONNECT/SOCKS5 handshake tới Telegram DC (`149.154.167.50:443` hoặc DC DNS)
  - `toTelegramPersonalChannelError(error)` → map `AUTH_KEY_UNREGISTERED` / `SESSION_REVOKED` / `USER_DEACTIVATED_BAN` (`SESSION_EXPIRED`), `FLOOD_WAIT_X` (`RATE_LIMITED` + `retryAfterMs`), `PEER_FLOOD` (`RATE_LIMITED`), `USER_IS_BLOCKED` / `PEER_ID_INVALID` (`INVALID_RECIPIENT`)
  - `buildTelegramGroupSourceId` / `isTelegramGroupSourceId` / `parseTelegramThreadTarget`

- [ ] **Step 1: Viết `session.ts`, `proxy.ts`, `proxy-check.ts` & unit test `proxy.test.ts`**
- [ ] **Step 2: Viết `error-mapper.ts`, `own-sends.ts`, `thread-target.ts` & test**
- [ ] **Step 3: Chạy `pnpm --filter @chatbotx.io/integration-telegram-personal test` — verify PASS**

---

### Task 4: MTProto Client Cache (`client.ts` / `with-api.ts`) & QR + 2FA Login Runtime

**Files:**
- Create: `integrations/telegram-personal/src/lib/client.ts`
- Create: `integrations/telegram-personal/src/lib/with-api.ts`
- Create: `integrations/telegram-personal/src/runtime/qr-login.ts`
- Test: `integrations/telegram-personal/__tests__/qr-login-runtime.test.ts`

**Interfaces:**
- Consumes: `@mtcute/node` (`TelegramClient`, `TcpTransport`, `HttpProxyTcpTransport`, `SocksProxyTcpTransport`), `@mtcute/core` (`MemoryStorage`), `qrcode`
- Produces:
  - `getTelegramApi(auth)` / `forgetTelegramApi(telegramUserId)` (TTL 15 phút hoặc giữ client nhẹ, invalidate khi fingerprint session/proxy đổi hoặc session lỗi)
  - `withTelegramApi(ctx, fn)` (tự động `markOffline` nếu session bị revoke/ban)
  - `runTelegramQrLogin({ signal, proxyUrl, apiId, apiHash, onQr, onScanned, onPasswordRequired, readPassword })`:
    - Gọi `client.signInQr({ onUrlUpdated, onQrScanned, password })`, tự render PNG base64 từ URL `tg://login?token=...`.
    - Khi Telegram yêu cầu 2FA (`password` callback được gọi): lấy `passwordHint` từ `account.getPassword()`, gọi `onPasswordRequired(hint)`, chờ `readPassword()` (có `AbortSignal` & hỗ trợ thử lại tối đa 3 lần khi nhập sai `PASSWORD_HASH_INVALID`).
    - Xong trả `{ telegramUserId, username, name, phoneNumber, avatarBytes?, stringSession }`.

- [ ] **Step 1: Viết unit test mock `@mtcute` `signInQr` cho 3 kịch bản: QR thành công không 2FA, QR + 2FA thành công, QR + 2FA sai mật khẩu / hủy / hết hạn**
- [ ] **Step 2: Cài đặt `client.ts`, `with-api.ts`, `qr-login.ts`**
- [ ] **Step 3: Chạy test & verify PASS**

---

### Task 5: Listener Runtime, Payload Normalization, Contact Sync & Group Fetcher

**Files:**
- Create: `integrations/telegram-personal/src/runtime/payload.ts`
- Create: `integrations/telegram-personal/src/runtime/listener.ts`
- Create: `integrations/telegram-personal/src/runtime/index.ts`
- Test: `integrations/telegram-personal/__tests__/payload.test.ts`

**Interfaces:**
- Produces:
  - `startTelegramListener(auth, handlers)`:
    - Kết nối MTProto client với `MemoryStorage` + `importSession` (+ proxy transport nếu có).
    - Nạp peer ban đầu từ `contacts.getContacts` & `messages.getDialogs` (batch đầu) để có sẵn `access_hash`.
    - Lắng nghe tin nhắn mới (`onNewMessage`): giữ cả tin nhắn từ Bot / `777000` (gắn `senderIsBot: true`) và Broadcast `Channel` (`chatKind: "channel"`, gắn metadata `readOnly` nếu tài khoản không có quyền post); chỉ **bỏ qua** `Saved Messages` (`chat.id === ownUserId`).
    - Lắng nghe sự kiện nhóm (`ChatAction` join/leave/kicked/title/photo/migratedTo) → emit `onGroupEvent`.
    - Theo dõi ngắt kết nối / session bị thu hồi (`AUTH_KEY_UNREGISTERED`, `SESSION_REVOKED`) → phân loại `"revoked" | "closed"` qua `onEnd`.
    - Expose handle `{ telegramUserId, ownUsername, stop, client (hoặc typed methods: syncContacts, iterDialogs, iterHistory, listGroups, getGroupDetails, downloadMedia) }` để `ListenerSupervisor` dùng cho `Coexist` & `syncContacts`.

- [ ] **Step 1: Viết test unit cho phân loại `User` / `Chat` / `Supergroup` / lọc bỏ `Broadcast Channel` & `Saved Messages`**
- [ ] **Step 2: Cài đặt `payload.ts`, `listener.ts`, `runtime/index.ts`**
- [ ] **Step 3: Chạy test & verify PASS**

---

### Task 6: Handlers Tin nhắn Đến (Text, Media, Sticker `.webp`/`.webm`/`.tgs`, Mention, Quote), Gửi đi & Contact Profile

**Files:**
- Create: `integrations/telegram-personal/src/handlers/message/incoming-message.ts`
- Create: `integrations/telegram-personal/src/handlers/message/outgoing-message.ts`
- Create: `integrations/telegram-personal/src/handlers/message/index.ts`
- Create: `integrations/telegram-personal/src/handlers/contact.ts`
- Create: `integrations/telegram-personal/src/handlers/conversation.ts`
- Create: `integrations/telegram-personal/src/lib/sticker.ts`
- Modify: `integrations/telegram-personal/src/integration.ts`
- Test: `integrations/telegram-personal/__tests__/incoming-message.test.ts`
- Test: `integrations/telegram-personal/__tests__/outgoing-message.test.ts`

**Interfaces:**
- Consumes: `storeIncomingImage` (`profile: "original"` cho sticker, `"media"` cho ảnh), `guardedGet`, `withTelegramApi`
- Produces:
  - `toIncomingMessage(ctx, payload, downloader?)`:
    - `sourceId = "${threadSourceId}:${msgId}"` (unique toàn inbox).
    - **Sticker (`msgKind === "sticker"`):**
      - `.webp` (`image/webp`) → `fileType: "image"`, `profile: "original"`.
      - `.webm` (`video/webm`) → `fileType: "gif"`, `profile: "original"` (tự phát `<video autoPlay loop muted playsInline>` trong `message-item.tsx`).
      - `.tgs` (`application/x-tgsticker`) → tải thumbnail WebP/PNG từ `doc.thumbnails` → `fileType: "image"`, `profile: "original"` (fallback `[sticker]` nếu không có thumb).
    - Photo / GIF (`animation` MP4) / Video / Voice / Audio / Document / Location / Contact card / Quote / Mentions / `telegramGroupSender`.
  - `sendMessage` & `sendFlowStep`:
    - Hỗ trợ `sendText` (chia chunk ≤ 4096 ký tự), `sendImage`, `sendMultipleImages` (album tối đa 10 ảnh), `sendGif`, `sendVideo`, `sendAudio`, `sendFile`, `typing`, `replyTo`, `@mention`.
    - Lưu `ownSendKey` vào `ctx.ephemeral` (TTL 10 phút) cho mỗi `msgId` gửi ra để chặn echo lặp.
  - `actions` trên `integration.ts`: `getGroupDetails`, `listGroups`, `fetchContacts`, `fetchAvatar`.

- [ ] **Step 1: Viết unit test (RED) cho sticker `.webp`, `.webm`, `.tgs` thumb, photo, quote, mention, outgoing send & chunking**
- [ ] **Step 2: Cài đặt `sticker.ts`, `incoming-message.ts`, `outgoing-message.ts`, `contact.ts`, `conversation.ts`, `integration.ts`**
- [ ] **Step 3: Chạy `pnpm --filter @chatbotx.io/integration-telegram-personal test && pnpm --filter @chatbotx.io/integration-telegram-personal check-types`**

---

## Phase 2: Database Schema, Relations & Workspace Purge (`packages/database` & `packages/utils`)

### Task 7: Đăng ký Enum, Tạo Schema `IntegrationTelegramPersonal`, Relations & Migration

**Files:**
- Modify: `packages/utils/src/channel.ts` (thêm `"telegramPersonal"` vào `channelTypes`, `CHANNEL_CAPABILITIES`, `coexistChannels`)
- Modify: `packages/utils/src/contact-identifier.ts` (thêm `"telegramPersonalUserId"` + config cho `telegramPersonal`)
- Modify: `packages/database/src/partials/credential.ts` (thêm `"telegramPersonal"` vào `credentialTypes` + `telegramPersonalCredentialSchema` / `Public` / `Update` cho `apiId` + `apiHash`)
- Modify: `packages/database/src/partials/integration.ts` (thêm `"telegramPersonal"`)
- Create: `packages/database/src/schema/integration-telegram-personal.ts`
- Modify: `packages/database/src/schema/index.ts`
- Create: `packages/database/src/relations/integration-telegram-personal.ts`
- Modify: `packages/database/src/relations/index.ts` (**2 chỗ:** `import` + `...spread`)
- Modify: `packages/database/src/types.ts`
- Modify: `packages/database/src/repositories/coexist-sync-run/integration-access.ts`
- Modify: `packages/database/scripts/backfill-connections/channel-fetchers.ts`
- Verify: `packages/database/src/schema/` workspace purge config (kiểm tra `HEAVY_WORKSPACE_TABLES` / purge test)

- [ ] **Step 1: Tạo `integration-telegram-personal.ts` schema + relations + cập nhật 6 file đăng ký**
- [ ] **Step 2: Sinh migration (KHÔNG chạy `db:migrate`!)**
  - Run: `pnpm --filter @chatbotx.io/database make:migration add_telegram_personal`
  - Kiểm tra kỹ file SQL vừa sinh (`CREATE TABLE "IntegrationTelegramPersonal"`, `ALTER TYPE "coexistChannel" ADD VALUE 'telegramPersonal'`, các index FK & unique constraints).
- [ ] **Step 3: Chạy `pnpm --filter @chatbotx.io/database lint` (`check-schema-drift` + `drizzle-kit check`) và `pnpm --filter @chatbotx.io/database test`**

---

## Phase 3: Packages Cascade, `Business` Services & Worker Queues

### Task 8: Cập nhật toàn bộ `Record<ChannelType, ...>` & Cấu hình Flow/SDK/Registry/Broadcast

**Files (theo kết quả grep toàn repo):**
- Modify: `packages/utils/src/broadcast.ts` (`telegramPersonalAllContacts`)
- Modify: `packages/utils/src/error-log.ts`
- Modify: `packages/utils/src/inbound-webhook-channel.ts`
- Modify: `packages/utils/src/inbox-image-support.ts`
- Modify: `packages/database/src/partials/broadcast.ts` (`telegramPersonalAllContacts: { requiresRecentInteractionWindow: false }`)
- Modify: `packages/sdk/src/lib/shared/messaging-window.ts`
- Modify: `packages/connections/src/registry.ts`
- Modify: `packages/channel-registry/src/registry.ts`
- Create: `packages/flow-config/src/channel-rules/policies/telegram-personal.ts`
- Modify: `packages/flow-config/src/channel-rules/policies/index.ts`
- Modify: `packages/flow-config/src/channel-rules/send-text-validator.ts` (giới hạn card/text phù hợp)
- Modify: `packages/worker-config/src/queues/low/index.ts` (thêm `telegramPersonalQrLogin`, `telegramPersonalGroupEvent`, `telegramPersonalSyncContacts`)
- Modify: `packages/worker-config/src/queues/integration/index.ts` (nếu cần job riêng)
- Update tests: `packages/flow-config/__tests__/button-limits.test.ts`, `channel-policies.test.ts`, `send-view-catalog-step.test.ts`, `packages/database/__tests__/broadcast-partial.test.ts`, `packages/utils/__tests__/coexist-channels.test.ts`

- [ ] **Step 1: Cập nhật các enum & policy map trong `utils`, `database/partials`, `sdk`, `connections`, `channel-registry`, `flow-config`, `worker-config`**
- [ ] **Step 2: Chạy `check-types` cho tất cả `packages/*` trên và sửa triệt để mọi lỗi `Record<ChannelType, ...>`**

---

### Task 9: Business Services (`TelegramPersonalQrSessionStore`, `IntegrationTelegramPersonalService` & Group/Coexist Wiring)

**Files:**
- Create: `packages/business/src/integration-telegram-personal/qr-session.ts` (gồm trạng thái `"password_required"`, `passwordHint`, `passwordAttempts`, và transient key Redis `telegram-personal:qr-2fa:<id>` mã hóa AES-GCM TTL 60s)
- Create: `packages/business/src/integration-telegram-personal/service.ts`
- Modify: `packages/business/src/index.ts`
- Modify: `packages/business/src/coexist/service.ts` (`coexistJobStrategies`: `telegramPersonal: { mode: "listener" }`)
- Modify: `packages/business/src/connection/store-bindings-channels.ts`
- Modify: `packages/business/src/contact/contact-inbox-identity.ts`
- Modify: `packages/business/src/contact/profile-refresh/rules.ts`
- Modify: `packages/business/src/inbox/connect-channel.ts` & `packages/business/src/inbox/utils.ts`
- Modify: `packages/business/src/integration/service.ts`
- Modify: `packages/business/src/broadcast/service.ts` (`telegramPersonalAllContacts`)
- Modify: `packages/business/src/capabilities/service.ts`
- Modify: `packages/business/src/product-message/catalog-sources.ts`
- Modify: `packages/business/src/translation/channel-limits.ts` (`4096`)
- Modify: `packages/business/src/workspace-lifecycle/service.ts` (`telegramPersonal` purge/teardown)
- Modify: `packages/business/src/channel-group/service.ts` (nếu có chỗ nào hardcode `"zaloPersonal"`, mở rộng hỗ trợ `"telegramPersonal"`)
- Test: `packages/business/__tests__/telegram-personal-qr-session.test.ts`, `packages/business/__tests__/integration-telegram-personal.service.test.ts`

**Interfaces:**
- Produces:
  - `telegramPersonalQrSessionStore` (`create`, `getById`, `update`, `requestCancel`, `setPendingPassword`, `takePendingPassword`)
  - `integrationTelegramPersonalService`:
    - `connectFromQr` (upsert `Inbox` + `IntegrationTelegramPersonal` + `Connection` + `recordConnectionAuthorization`)
    - `listListenTargets`, `markListenerConnected`, `markListenerStopped`
    - `syncContactsBulk` (nhận danh sách contacts từ `contacts.getContacts`, deduplicate theo `sourceId`, tạo `Contact` + `ContactInbox` không trùng lặp, cập nhật `contactsLastSyncedAt` / `contactsSyncedCount`)
    - `updateGroupSettings`, `setProxy`, `reconnect`, `disconnect`

- [ ] **Step 1: Viết `qr-session.ts` + unit test (kiểm chứng `password_required`, mã hóa 2FA transient key, atomic `takePendingPassword`)**
- [ ] **Step 2: Viết `integration-telegram-personal/service.ts` & hoàn thiện các map trong `packages/business`**
- [ ] **Step 3: Chạy `pnpm --filter @chatbotx.io/business test && pnpm --filter @chatbotx.io/business check-types`**

---

## Phase 4: Worker Runtime, Contacts Sync, History Sync & Group Chat (`apps/worker`)

### Task 10: `TelegramPersonalListenerSupervisor`, QR+2FA Worker, Sync Contacts & History Sync 1:1

**Files:**
- Modify: `apps/worker/package.json` (`@chatbotx.io/integration-telegram-personal`)
- Modify: `apps/worker/src/services/integrations.ts`
- Modify: `apps/worker/src/env.ts` (chỉ thêm `TELEGRAM_PERSONAL_LISTENER_ENABLED`, `TELEGRAM_PERSONAL_MAX_LISTENERS`, optional fallback `TELEGRAM_PERSONAL_API_ID`/`HASH`; ưu tiên đọc credential mã hóa từ `platformCredentialService`)
- Modify: `apps/worker/src/integration/handlers/automated-response/index.ts` & `group-trigger.ts` (vẫn lưu & thông báo tin từ bot/channel bình thường, nhưng chặn AI auto-reply cho Broadcast Channel hoặc contact bot khi `aiRepliesToBots = false`)
- Create: `apps/worker/src/telegram-personal/listener-supervisor.ts` (hoặc tái sử dụng generic lease supervisor nếu trích xuất được helper chung với `zalo-personal`)
- Create: `apps/worker/src/telegram-personal/start.ts`
- Create: `apps/worker/src/telegram-personal/qr-login.ts`
- Create: `apps/worker/src/telegram-personal/sync-contacts.ts`
- Create: `apps/worker/src/telegram-personal/history-sync.ts`
- Create: `apps/worker/src/telegram-personal/group-inbound.ts`
- Create: `apps/worker/src/telegram-personal/group-event.ts`
- Modify: `apps/worker/src/low/worker.ts` (đăng ký consumer cho `telegramPersonalQrLogin`, `telegramPersonalGroupEvent`, `telegramPersonalSyncContacts`)
- Modify: `apps/worker/src/integration/handlers/received-message.ts` (gọi `resolveTelegramPersonalGroupInbound` khi `integrationType === "telegramPersonal"`)
- Modify: `apps/worker/src/integration/handlers/step.ts`
- Modify: `apps/worker/src/integration/handlers/inbox_labels/index.ts`
- Modify: `apps/worker/src/schedule/handlers/scan-coexist-runs.ts` (giữ `LISTENER_DRIVEN_COEXIST_CHANNELS` bỏ qua `telegramPersonal` khi scheduler chạy)
- Test: `apps/worker/__tests__/telegram-personal-qr-login.test.ts`, `apps/worker/__tests__/telegram-personal-group-receive.test.ts`, `apps/worker/__tests__/telegram-personal-history-sync.test.ts`, `apps/worker/__tests__/telegram-personal-sync-contacts.test.ts`

- [ ] **Step 1: Viết `qr-login.ts` (worker xử lý QR + chờ mật khẩu 2FA từ Redis + retry khi sai pass)**
- [ ] **Step 2: Viết `listener-supervisor.ts` & `start.ts` (Redis lease, proxy fallback check sau 3 lỗi liên tiếp, enqueue `incomingMessage` / `incomingMessageEcho` / `telegramPersonalGroupEvent`)**
- [ ] **Step 3: Viết `sync-contacts.ts` (gọi `contacts.getContacts`, upsert contact + `ContactInbox`, tôn trọng `FloodWaitError`, tùy chọn enqueue `updateContactAvatar`)**
- [ ] **Step 4: Viết `history-sync.ts` (dùng `CoexistSyncRun` `mode: "listener"`, duyệt `iterDialogs` 1:1 + `iterHistory` trong 90 ngày, import qua `bulkImportContacts` / `bulkImportMessages`)**
- [ ] **Step 5: Viết `group-inbound.ts` & `group-event.ts` (dùng chung `ChannelGroup` / `ChannelGroupMember` & `groupSender`)**
- [ ] **Step 6: Chạy `NODE_OPTIONS="--max-old-space-size=4096" pnpm --filter worker check-types` & `pnpm --filter worker test`**

---

## Phase 5: Builder Public/Private oRPC APIs & Server Actions (`apps/builder`)

### Task 11: Public API (`api/public.ts`), Internal API, Actions & Router Registration

**Files:**
- Modify: `apps/builder/package.json` (`@chatbotx.io/integration-telegram-personal`)
- Modify: `apps/builder/src/integration.ts` (cả import + entry)
- Create: `apps/builder/src/features/integration-telegram-personal/lib/constants.ts`
- Create: `apps/builder/src/features/integration-telegram-personal/lib/telegram-proxy-tester.ts`
- Create: `apps/builder/src/features/integration-telegram-personal/lib/register-telegram-proxy-tester.ts` (tránh kéo Node-only vào Edge — Invariant 25!)
- Create: `apps/builder/src/features/integration-telegram-personal/lib/manage-telegram-personal.ts`
- Create: `apps/builder/src/features/integration-telegram-personal/schema/request.ts`
- Create: `apps/builder/src/features/integration-telegram-personal/schema/resource.ts`
- Create: `apps/builder/src/features/integration-telegram-personal/api/public.ts`
- Create: `apps/builder/src/features/integration-telegram-personal/api/index.ts`
- Create: `apps/builder/src/features/integration-telegram-personal/actions/disconnect.action.ts`
- Create: `apps/builder/src/features/integration-telegram-personal/queries/index.ts`
- Modify: `apps/builder/src/app/api/[[...rest]]/route.ts` & `apps/builder/src/app/rpc/[[...rest]]/route.ts` (đăng ký `register-telegram-proxy-tester`)
- Modify: `apps/builder/src/routers/index.ts` & `apps/builder/src/routers/public.ts`
- Modify: `apps/builder/src/features/channel-groups/lib/manage-channel-groups.ts` (hỗ trợ cả `zaloPersonal` lẫn `telegramPersonal` khi sync members / resolve profile / list live groups)
- Test: `apps/builder/__tests__/telegram-personal-api.test.ts`

**Public API Operations (`telegramPersonal.*`):**
- `listAccounts` (`GET /telegram-personal/accounts`)
- `startQrLogin` (`POST /telegram-personal/qr-login/start`)
- `getQrLogin` (`GET /telegram-personal/qr-login/{sessionId}`)
- `submitQrPassword` (`POST /telegram-personal/qr-login/{sessionId}/password` — gửi mật khẩu 2FA)
- `cancelQrLogin` (`POST /telegram-personal/qr-login/{sessionId}/cancel`)
- `reconnect` (`POST /telegram-personal/accounts/{id}/reconnect`)
- `testProxy` / `setProxy` (`POST .../proxy/test`, `PUT .../proxy`)
- `syncContacts` (`POST /telegram-personal/accounts/{id}/sync-contacts`)
- `setHistorySync` / `getHistorySyncStatus`
- `updateGroupSettings` / `syncLiveGroups`

- [ ] **Step 1: Cài đặt Node-only proxy tester + `manage-telegram-personal.ts`**
- [ ] **Step 2: Viết `api/public.ts` & `api/index.ts`, đăng ký vào `routers/public.ts` & `routers/index.ts`**
- [ ] **Step 3: Mở rộng `manage-channel-groups.ts` hỗ trợ `telegramPersonal`**
- [ ] **Step 4: Chạy `pnpm --filter builder test __tests__/edge-instrumentation-graph.test.ts __tests__/public-spec-mcp.test.ts` và update snapshot `public-spec-operations.test.ts.snap` nếu cần; thực hiện quy trình `cli-mcp-docs` skill**

---

## Phase 6: Builder UI, Inbox & i18n (`apps/builder`)

### Task 12: Giao diện Kết nối QR+2FA, Quản lý Tài khoản, Proxy, Sync Contacts, History & Group Settings

**Files:**
- Create: `apps/builder/src/features/platform-credentials/telegram-personal/telegram-personal-settings.tsx`, `update-telegram-personal-settings.action.ts`, `delete-telegram-personal-settings.action.ts`
- Modify: `apps/builder/src/features/platform-credentials/manage-platform-credentials.tsx` (hiển thị card cấu hình `API ID` + `API Hash` trên `/admin/platform-credentials` & `/manage/platform-credentials`)
- Modify: `apps/builder/src/features/inboxes/components/inbox-icon.tsx`
- Modify: `apps/builder/src/features/contacts/lib/channel-identity.ts` & `scoped-identity-rows.ts`
- Modify: `apps/builder/src/features/contact-filter/components/contact-filter-config.ts`
- Modify: `apps/builder/src/features/broadcasts/components/broadcast-target-card.tsx`, `broadcast-flow-targets.tsx`, `use-broadcast-page-templates.ts`, `broadcast-inbox-label.ts`
- Modify: `apps/builder/src/app/(no-sidebar)/channels/create/page.tsx`
- Create: `apps/builder/src/app/space/[workspaceId]/(settings)/settings/channels/telegramPersonal/page.tsx`
- Create: `apps/builder/src/features/integration-telegram-personal/telegram-personal-manage.tsx`
- Create: `apps/builder/src/features/integration-telegram-personal/components/telegram-personal-qr-dialog.tsx` (QR + tự chuyển màn hình nhập **2FA Cloud Password** kèm `passwordHint` & thông báo sai MK!)
- Create: `apps/builder/src/features/integration-telegram-personal/components/telegram-personal-proxy-dialog.tsx`
- Create: `apps/builder/src/features/integration-telegram-personal/components/telegram-personal-history-sync-dialog.tsx`
- Create: `apps/builder/src/features/integration-telegram-personal/components/telegram-group-settings-dialog.tsx` (dùng sẵn chuẩn `flex max-h-[85vh] flex-col overflow-hidden sm:max-w-2xl` + `table-fixed`!)
- Create: `apps/builder/src/features/integration-telegram-personal/components/telegram-personal-disconnect.tsx`
- Create: `apps/builder/src/features/integration-telegram-personal/components/use-invalidate-telegram-personal.ts`
- Modify: `apps/builder/messages/en.json`, `apps/builder/messages/vi.json` (và các file locale khác qua đồng bộ i18n)

- [ ] **Step 1: Cập nhật các `Record<ChannelType, ...>` UI (`inbox-icon`, `contacts`, `contact-filter`, `broadcasts`, `/channels/create`)**
- [ ] **Step 2: Xây dựng `TelegramPersonalQrDialog` (hỗ trợ QR xoay 30s + form 2FA Cloud Password), `TelegramPersonalManage` (nút **Sync contacts**, **History**, **Proxy**, **Groups**, **Reconnect**, **Disconnect**)**
- [ ] **Step 3: Tạo route `settings/channels/telegramPersonal/page.tsx` có `requireVisibleChannel`**
- [ ] **Step 4: Cập nhật `messages/en.json` & `messages/vi.json`, chạy `pnpm --filter builder i18n:check`**

---

## Phase 7: End-to-End Verification & Production Rollout Checklist

### Task 13: Kiểm tra toàn Repo, Build Docker & Xác minh Triển khai

**Files:**
- Create: `docs/telegram-personal.md` (tài liệu kiến trúc & vận hành kênh mới)
- Verify: Toàn repo + Dockerfiles

- [ ] **Step 1: Kiểm tra circular dependency & lint toàn repo**
  - Run: `pnpm lint && pnpm check:circular`
  - Expected: Pass sạch (invariants, Drizzle drift, i18n, Ultracite, không có circular import).
- [ ] **Step 2: Typecheck & Unit/Integration Tests**
  - Run:
    ```bash
    pnpm --filter @chatbotx.io/integration-telegram-personal test
    pnpm --filter @chatbotx.io/database test
    pnpm --filter @chatbotx.io/business test
    pnpm --filter worker test
    pnpm --filter builder test
    pnpm check-types
    ```
  - Expected: Tất cả test & typecheck pass.
- [ ] **Step 3: Kiểm tra quy trình `cli-mcp-docs` & `workspace-purge` tests**
  - Verify `Channel` enum, OpenAPI ops snapshot, CLI/MCP docs, và `pnpm --filter @chatbotx.io/database test:db` (nếu có DB local test).
- [ ] **Step 4: Docker Build Check (đặc biệt xác nhận `@mtcute/wasm` trong `worker` image)**
  - Run:
    ```bash
    DOCKER_BUILDKIT=1 docker build --platform linux/amd64 -f apps/worker/docker/Dockerfile -t chatbotx-worker:test-tg-personal .
    DOCKER_BUILDKIT=1 docker build --platform linux/amd64 -f apps/builder/docker/Dockerfile -t chatbotx-builder:test-tg-personal .
    ```
- [ ] **Step 5: Quy trình Deploy Production (chỉ thực hiện khi user duyệt)**
  - Backup PostgreSQL trước migration.
  - Review và apply migration `add_telegram_personal` (chờ xác nhận user).
  - Deploy `worker` & `builder`, sau đó mở giao diện **Platform Credentials** (`/admin/platform-credentials` hoặc `/manage/platform-credentials`) nhập `API ID` & `API Hash` lấy từ `my.telegram.org` (không cần sửa `.env` server).
  - Kiểm tra log `Telegram personal listener started`, test QR + 2FA, Sync Contacts, History 1:1, tin nhắn/thông báo từ Bot & Channel, Sticker (`.webp`/`.webm`/`.tgs`), và Group Chat.
