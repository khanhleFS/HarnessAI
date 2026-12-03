# GUIDELINES — Setup & Sử dụng `dsh-jira-harness` (1 Luồng Chuẩn)

Hướng dẫn theo đúng **1 cách duy nhất, chạy ổn định trên Windows + App DeepSeek Harness Desktop**.

### Yêu cầu sẵn có
- **Node.js `>= 22.6`**, **`git`**, **App DeepSeek Harness Desktop**
- **GitHub account** (có quyền push vào repo dự án)
- **Jira Cloud account** (project có sẵn label `ai-ready` và status `In Review`, tạo API token tại https://id.atlassian.com/manage-profile/security/api-tokens)

---

## Phần 1 — Setup 1 lần trên máy (5 bước tuần tự)

### Bước 1: Cài & đăng nhập GitHub CLI (`gh`)
1. Bấm phím **Windows** → gõ `cmd` → bấm **`Ctrl + Shift + Enter`** (mở bằng Administrator) → chạy:
   ```powershell
   winget install --id GitHub.cli --accept-package-agreements --accept-source-agreements
   ```
2. **Mở cửa sổ terminal mới** và đăng nhập GitHub:
   ```powershell
   gh --version
   gh auth login
   gh auth status
   ```

### Bước 2: Build plugin & cài 4 Agent Presets
Mở terminal tại thư mục gốc plugin (`D:\project-coding-files\github\HarnessAI`) và chạy:
```powershell
npm install
npm run build
node lib/cli.js install-presets
```

### Bước 3: Gắn plugin vào App DSH Desktop & Restart hẳn App
1. Mở App **DeepSeek Harness Desktop** → đổi Mode sang **Creator mode** → nhắn:
   ```text
   Cài giúp tôi local plugin bundle tại D:\project-coding-files\github\HarnessAI vào profile desktop
   ```
2. **Tắt hẳn tiến trình DSH Desktop (kể cả icon ở System Tray) rồi mở lại** bằng PowerShell:
   ```powershell
   Stop-Process -Name "DeepSeek Harness" -Force -ErrorAction SilentlyContinue
   Start-Process "D:\program-files\DeepseekHarness\DeepSeek Harness.exe"
   ```
   *(Mở lại xong, quay về **`Standard mode`** và gõ `/` thấy hiện `/preflight`, `/plan-prd`, `/run-backlog`, `/ticket`, `/fix-review`, `/jira-auth` là thành công.)*

### Bước 4: Lưu Jira Token an toàn (bên ngoài repo)
Trong ô chat của App DSH Desktop (**Standard mode**), gõ:
```text
/jira-auth set https://ten-cong-ty.atlassian.net email-jira-cua-ban@gmail.com <MA_JIRA_API_TOKEN>
/jira-auth status
```
Token sẽ được cất vào kho mã hóa `~/.dsh/.credentials.yaml` (không lưu vào lịch sử chat và **không** đặt vào `.env` của repo code — xem thêm [ENV-SETUP.md](./ENV-SETUP.md)).

### Bước 5: Chuẩn bị Repo Dự án Đích
Tại thư mục repo dự án bạn muốn AI vào code (ví dụ `D:\project-coding-files\github\demo-target-app`):
1. Đảm bảo git đang sạch (`git status --porcelain` rỗng) và đã có remote `origin` trên GitHub.
2. Copy [`templates/AGENTS.target-repo.md`](./templates/AGENTS.target-repo.md) sang `AGENTS.md` ở gốc repo đích, điền đúng lệnh build/test (ví dụ `npm test`), rồi `git add AGENTS.md` và commit lên nhánh mặc định (`main`).
3. Trong App DSH Desktop khi mở repo đó, bấm nút hình cái khiên góc dưới trái ô chat → chọn **`Full Access`** (tránh lỗi sandbox ACL Windows trên ổ `D:`; các luật bảo vệ `dsh-jira-harness guard` chặn push `main`, đọc `.env`, merge PR vẫn luôn hoạt động).

---

## Phần 2 — Sử dụng hàng ngày (trong `Standard mode`)

> **Luôn chat ở `Standard mode`** — 4 preset (`Jira PRD Planner`, `Jira Spec Analyst`, `Jira Implementer`, `Jira Verifier`) sẽ tự được gọi ngầm đúng lúc.

### Bước 1: Kiểm tra trước khi chạy
```text
/preflight KAN-1
```
*(Đảm bảo xanh hết không còn `[FAIL]`.)*

### Bước 2: Phân rã PRD thành Jira Tickets *(bỏ qua nếu bạn đã tạo ticket tay)*
Đặt file mô tả sản phẩm `PRD.md` vào repo đích, rồi gõ:
```text
/plan-prd PRD.md KAN
```
→ AI đọc PRD + repo, in bảng đề xuất các ticket → bạn gõ **`OK`** → AI tự tạo Epic & các Task (gắn sẵn `ai-ready`) lên Jira.

### Bước 3: Cho AI làm ticket ra Draft PR
- Làm **1 ticket chỉ định**:
  ```text
  /ticket KAN-5
  ```
- Hoặc tự chạy **lần lượt nhiều ticket** đang `To Do` & không bị block:
  ```text
  /run-backlog KAN 5
  ```
→ AI tự phân tích spec → tạo nhánh `ai/*` → code + viết test → verify độc lập → push nhánh → mở **Draft PR** trên GitHub → dán link PR lên Jira và chuyển trạng thái sang **`In Review`**.

### Bước 4: Review, sửa tiếp & Merge
1. Mở link **Draft PR** trên GitHub để xem code và chạy thử.
2. Nếu cần AI sửa thêm: để lại comment review ngay trên PR đó, rồi quay lại DSH gõ:
   ```text
   /fix-review <SO-PR>
   ```
3. Khi đạt yêu cầu: bấm **Ready for review → Merge pull request** trên GitHub và kéo Jira ticket sang **`Done`**.

---

## Phần 3 — 4 lỗi hay gặp nhất & cách xử lý ngay

| Lỗi gặp phải | Cách xử lý |
|---|---|
| Cài xong nhưng không thấy lệnh `/` mới | App còn chạy ngầm ở System Tray → chạy `Stop-Process -Name "DeepSeek Harness" -Force` rồi mở lại App |
| Lỗi `SetNamedSecurityInfoW` / Win32 error `5` | Đổi nút cái khiên góc dưới trái ô chat từ `Workspace Write` sang **`Full Access`** |
| Chạy `/ticket` bị báo *"PR vẫn mở ở Draft / In Review"* | Ticket đó đã có PR mở rồi: vào GitHub Merge PR đó, hoặc dùng `/fix-review <SO-PR>` nếu muốn sửa tiếp |
| Báo `Ticket ... is already locked by pid ...` | Gõ `/ticket-lock release <KEY>` rồi chạy lại |
