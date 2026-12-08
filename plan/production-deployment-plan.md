# Kế hoạch triển khai ChatbotX lên Production (`sshh.thinhpxp.io.vn`)

- **Mục tiêu:** Triển khai full stack ChatbotX chạy 24/7 trên máy chủ `thinhpxp@sshh.thinhpxp.io.vn` (Fedora 44, Docker 29.6.1, Nginx + Cloudflare Tunnel), truy cập an toàn qua HTTPS từ mọi nơi.
- **Tên miền dự kiến (có thể thay đổi khi triển khai):**
  - Giao diện chính & Webhook: `https://chat.thinhpxp.io.vn`
  - Media / S3 Storage công khai (RustFS): `https://cdn-chat.thinhpxp.io.vn`
- **Lưu ý port trên server:** `5432` (Postgres), `6379` (Redis), `8080` đã có dịch vụ khác sử dụng → bắt buộc đổi sang `15432`, `16379`, `18080` và bind về `127.0.0.1`.

---

## Mô hình triển khai (Architecture)

```mermaid
flowchart LR
    User["Người dùng / Facebook / Telegram"] -->|HTTPS| CF["Cloudflare Edge & Tunnel"]
    CF -->|cloudflared native| NGX["Nginx native (127.0.0.1:8088 / 8089)"]
    NGX -->|chat.thinhpxp.io.vn| BLD["Container: builder (127.0.0.1:3123)"]
    NGX -->|cdn-chat.thinhpxp.io.vn| S3["Container: filesystem / RustFS (127.0.0.1:9000)"]

    subgraph Docker["Docker Compose (/opt/chatbotx) - Network nội bộ"]
        BLD --> PG["Container: postgres (TimescaleDB + pgvector, host 15432)"]
        BLD --> RDS["Container: redis (host 16379)"]
        BLD --> S3
        BLD --> RT["Container: realtime (host 1999)"]
        WRK["Container: worker"] --> PG
        WRK --> RDS
        WRK --> S3
        WRK -->|internal net| JSEX["Container: javascript-executor"]
    end
```

| Thành phần | Hình thức chạy | Chi tiết |
| :--- | :--- | :--- |
| **Cloudflare Tunnel (`cloudflared`)** | **Native (systemd)** | Dùng chung tunnel đang chạy sẵn trên server; cấu hình Public Hostname trên Cloudflare Zero Trust Dashboard. |
| **Nginx** | **Native (systemd)** | Dùng chung Nginx của server; thêm `/etc/nginx/conf.d/chatbotx.conf` lắng nghe `127.0.0.1:8088` và `127.0.0.1:8089`. |
| **PostgreSQL** | **Container riêng** | `timescale/timescaledb-ha:pg18.4-ts2.27.2-all` (có TimescaleDB + pgvector), map `127.0.0.1:15432:5432`. |
| **Redis** | **Container riêng** | `redis:8.8.0-alpine` cho BullMQ, Redis Streams và cache, map `127.0.0.1:16379:6379`. |
| **Builder, Worker, Realtime, JS Executor, RustFS, MailHog, Adminer** | **Container riêng** | Cô lập hoàn toàn trong `/opt/chatbotx`, bind `127.0.0.1` trên host. |

---

## Phase 1: Chuẩn bị thư mục & Docker Compose trên server

**Mục tiêu:** Có thư mục `/opt/chatbotx` sạch sẽ, tách biệt port khỏi các dịch vụ hiện có (`postiz`, `ghost`, `smartdraftinghub`).

1. Tạo thư mục triển khai và cấp quyền cho `thinhpxp`:
   ```bash
   sudo mkdir -p /opt/chatbotx
   sudo chown -R thinhpxp:thinhpxp /opt/chatbotx
   git clone https://github.com/ChatbotXIO/chatbotx-docker-compose.git /opt/chatbotx
   ```
2. Tạo `/opt/chatbotx/docker-compose.override.yml` để:
   - Đổi port tránh xung đột (`15432`, `16379`, `18080`).
   - Bind các cổng dịch vụ về `127.0.0.1` (chỉ nhận traffic qua Nginx / Cloudflare Tunnel hoặc SSH tunnel, không mở trực tiếp ra Internet).
   - Nạp biến môi trường production từ `.env` và gắn `REALTIME_PROXY_URL=http://realtime:1999`.

**Tiêu chí hoàn thành Phase 1:**
- `cd /opt/chatbotx && docker compose config --quiet` chạy thành công, không còn port `5432`, `6379`, `8080`.

---

## Phase 2: Cấu hình bảo mật & Biến môi trường Production

**Mục tiêu:** Thay toàn bộ secret mặc định, cấu hình domain HTTPS và phân quyền Admin (`/manage`).

1. Sinh các secret key mới trên server (tuyệt đối không dùng key mặc định trong repo):
   - `BETTER_AUTH_SECRET` (`openssl rand -base64 32`)
   - `ENCRYPTION_KEY` (`openssl rand -hex 32`) — *khóa mã hóa session Zalo/token kênh, bắt buộc sao lưu an toàn*
   - `JAVASCRIPT_EXECUTOR_TOKEN` (`openssl rand -hex 24`)
   - `REALTIME_API_KEY` (`openssl rand -hex 24`)
   - `REALTIME_BROADCAST_SECRET` (`openssl rand -hex 32`)
   - `POSTGRES_PASSWORD` & `RUSTFS_SECRET_KEY`
2. Cấu hình các biến URL & vận hành trong `/opt/chatbotx/.env` (và ánh xạ vào `builder` / `worker` / `realtime`):
   - `NEXT_PUBLIC_EDITION=community`
   - `PLATFORM_ADMIN_EMAIL=thinhpxp@gmail.com`
   - `NEXT_PUBLIC_BUILDER_URL=https://chat.thinhpxp.io.vn`
   - `BETTER_AUTH_URL=https://chat.thinhpxp.io.vn`
   - `FORCE_PUBLIC_HTTPS=true`
   - `S3_ENDPOINT=http://filesystem:9000` (nội bộ Docker)
   - `NEXT_PUBLIC_STORAGE_URL=https://cdn-chat.thinhpxp.io.vn/chatbotx/`
   - `NEXT_PUBLIC_ASSET_URL=https://cdn-chat.thinhpxp.io.vn/chatbotx/`
3. Cấu hình Email (`SMTP_SERVER`, `SMTP_FROM`):
   - **Tùy chọn A (Mở cho nhiều người dùng):** Điền SMTP thật (Gmail App Password, Resend, Brevo...).
   - **Tùy chọn B (Chỉ dùng cá nhân/nội bộ):** Dùng MailHog qua SSH tunnel để kích hoạt tài khoản admin lần đầu, sau đó đặt `AUTH_DISABLE_SIGNUP=true` để khóa đăng ký tự do.

**Tiêu chí hoàn thành Phase 2:**
- File `/opt/chatbotx/.env` có đầy đủ secret mới, quyền file `chmod 600 /opt/chatbotx/.env`.

---

## Phase 3: Cấu hình Nginx & Cloudflare Tunnel

**Mục tiêu:** Đưa `chat.thinhpxp.io.vn` và `cdn-chat.thinhpxp.io.vn` ra Internet qua HTTPS thông qua kiến trúc Nginx + `cloudflared` sẵn có.

1. Tạo file `/etc/nginx/conf.d/chatbotx.conf` (theo chuẩn `postiz.conf` hiện có trên server):
   - Server block 1 (`127.0.0.1:8088`, `server_name chat.thinhpxp.io.vn`):
     - `proxy_pass http://127.0.0.1:3123;`
     - Bật `Upgrade` / `Connection "upgrade"` cho WebSocket, `X-Forwarded-Proto https`, `CF-Connecting-IP`, `client_max_body_size 100M`.
   - Server block 2 (`127.0.0.1:8089`, `server_name cdn-chat.thinhpxp.io.vn`):
     - `proxy_pass http://127.0.0.1:9000;`
     - `client_max_body_size 100M;`
2. Kiểm tra và reload Nginx:
   ```bash
   sudo nginx -t && sudo systemctl reload nginx
   ```
3. Trên **Cloudflare Zero Trust Dashboard** (vì `cloudflared.service` chạy bằng token):
   - Thêm Public Hostname `chat.thinhpxp.io.vn` → `HTTP` → `127.0.0.1:8088`
   - Thêm Public Hostname `cdn-chat.thinhpxp.io.vn` → `HTTP` → `127.0.0.1:8089`

**Tiêu chí hoàn thành Phase 3:**
- `sudo nginx -t` pass, Cloudflare Tunnel trỏ đúng 2 subdomain.

---

## Phase 4: Khởi chạy Docker Stack & Kiểm tra vận hành (Smoke Test)

**Mục tiêu:** Toàn bộ container khởi động sạch, database migrate/seed thành công và truy cập được qua domain HTTPS.

1. Pull images và khởi động stack:
   ```bash
   cd /opt/chatbotx
   docker compose pull
   docker compose up -d
   ```
2. Theo dõi trạng thái & logs:
   ```bash
   docker compose ps
   docker compose logs -f builder worker realtime
   ```
3. Kiểm tra thực tế:
   - `curl -sS https://chat.thinhpxp.io.vn/api/health` trả về `{"status":"healthy","service":"builder"}`.
   - Mở trình duyệt vào `https://chat.thinhpxp.io.vn`, đăng ký/đăng nhập bằng `thinhpxp@gmail.com`.
   - Kiểm tra trang quản trị `https://chat.thinhpxp.io.vn/manage` truy cập được.
   - Thử upload một ảnh (avatar hoặc trong flow) và xác nhận URL ảnh tải được qua `https://cdn-chat.thinhpxp.io.vn/chatbotx/...`.

**Tiêu chí hoàn thành Phase 4:**
- Tất cả container `healthy`/`Up`, truy cập được web UI từ mạng ngoài (ví dụ 4G trên điện thoại).

---

## Phase 5: Sao lưu (Backup) & Bảo trì

**Mục tiêu:** Đảm bảo không mất dữ liệu khách hàng, tin nhắn, flow và session Zalo khi nâng cấp hoặc gặp sự cố.

1. Sao lưu offline file `/opt/chatbotx/.env` (đặc biệt là `ENCRYPTION_KEY` và `BETTER_AUTH_SECRET`).
2. Bổ sung vào `/home/thinhpxp/server-backup.sh` các bước sao lưu:
   - Dump PostgreSQL của ChatbotX (`docker compose -f /opt/chatbotx/docker-compose.yml exec -T postgres pg_dump -U chatbotx chatbotx`).
   - Sao lưu volume `filesystem-data` (RustFS media).
3. Quy trình cập nhật phiên bản mới sau này:
   ```bash
   cd /opt/chatbotx && docker compose pull && docker compose up -d
   ```

**Tiêu chí hoàn thành Phase 5:**
- Chạy thử backup thành công và thấy file backup nằm trong `/mnt/backup_disk/backups`.

---

## Phase 6: Kết nối các kênh chat sau khi Go-Live

Thực hiện hoàn toàn trên giao diện web `https://chat.thinhpxp.io.vn`:

1. **Zalo cá nhân (`Zalo Personal`):**
   - Vào Workspace → **Settings → Channels → Zalo Personal** → quét mã QR bằng app Zalo trên điện thoại.
2. **Telegram / Telegram Business:**
   - Tạo bot tại `@BotFather`, bật **Business Mode** (nếu muốn gắn nick cá nhân — cần Telegram Premium).
   - Dán Bot Token vào Workspace → **Settings → Channels → Telegram** (hệ thống tự đăng ký webhook về `https://chat.thinhpxp.io.vn`).
3. **Facebook Page (`Messenger`):**
   - Vào `https://chat.thinhpxp.io.vn/manage` để nhập **Meta App ID / App Secret** (1 lần cho toàn hệ thống).
   - Quay lại Workspace → **Settings → Channels → Messenger** → bấm Connect để chọn Facebook Page.
4. **Webchat:**
   - Tạo widget trong Workspace → **Settings → Channels → Webchat** và lấy đoạn mã nhúng gắn lên website.

---

## Phase 7: Dọn dẹp rác

Thực hiện dọn dẹp các bản docker build không còn sử dụng nhằm giải phóng tài nguyên máy chủ.