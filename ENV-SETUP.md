# Hướng dẫn Thiết lập Biến Môi trường & Bảo mật (`ENV-SETUP.md`)

Tài liệu này giúp người dùng tải plugin **`dsh-jira-harness`** tự thiết lập cấu hình và khóa kết nối theo đúng kiến trúc phân tách **4 Scope bảo mật** (không để lộ API Token vào thư mục repo code hay ngữ cảnh của AI Model).

---

## 1. Nguyên tắc Phân vùng theo 4 Scope

| Scope | Nơi lưu trữ chuẩn | Chứa gì? | AI Model có đọc được không? |
| :--- | :--- | :--- | :--- |
| **1. Admin (Người vận hành)** | Trình quản lý tài khoản Atlassian / GitHub + lệnh `/jira-auth` | Khởi tạo Bot Account, cấp quyền tối thiểu, đặt Branch Protection cho nhánh `main`. | **Không** |
| **2. Harness Vault (Ngoài mọi repo code)** | Kho mã hóa DSH (`~/.dsh/.credentials.yaml` qua `ctx.get('credentials')`) và `~/.dsh-jira-harness/.env` (`0600`) | `JIRA_API_TOKEN`, `JIRA_BASE_URL`, `JIRA_EMAIL` (cùng `DEEPSEEK_API_KEY` nếu chạy CLI headless rời). | **Không** (`recordInput: false` không ghi log chat; không bơm vào `process.env`). |
| **3. Target Repo (`<repo-đích>/.env`)** | File `.env` tại từng dự án mà bot sẽ viết code | **CHỈ chứa quy tắc không nhạy cảm** (`JIRA_DEFAULT_PROJECT`, `JIRA_REQUIRED_LABEL`, `JIRA_ALLOWED_TRANSITIONS`, `HARNESS_MAX_FIX_ROUNDS`). | **Bị chặn đọc trực tiếp** bởi `guard.ts`, và **tự động loại bỏ mọi khóa `*_TOKEN` / `*_SECRET` / `*_KEY`** nếu người dùng lỡ đặt nhầm vào đây! |
| **4. 3rd Party (Jira, GitHub, LLM)** | HTTPS tới Jira Cloud + `gh auth login` (OS Credential Manager) | Header `Authorization` gắn ngầm ở tầng Host; comment gửi ra ngoài đều qua bộ lọc `redactSecrets()`. | **Không** |

---

## 2. Thiết lập Kết nối Jira (Làm 1 lần duy nhất cho toàn máy)

### Bước 2.1: Chuẩn bị tài khoản Jira Bot (Khuyến nghị Least-Privilege)
1. Tạo tài khoản riêng cho bot (hoặc dùng tài khoản thử nghiệm khi demo cá nhân).
2. Cấp đúng các quyền trong Jira Project: **Browse Projects**, **Create Issues** (nếu dùng `/plan-prd`), **Add Comments**, **Transition Issues** (không cấp quyền Project Admin).
3. Đảm bảo bảng Jira có trạng thái **`In Review`** và nhãn **`ai-ready`**.
4. Tạo API Token tại: https://id.atlassian.com/manage-profile/security/api-tokens

### Bước 2.2: Lưu khóa an toàn bên ngoài Repo Đích (Chọn Cách A hoặc Cách B)

#### Cách A — Dùng trên ứng dụng DeepSeek Harness Desktop / Web (Khuyến nghị nhất)
Mở bất kỳ phiên chat nào trong DSH và gõ lệnh slash command trực tiếp:

```text
/jira-auth set https://ten-cong-ty.atlassian.net bot@ten-cong-ty.com <MA_JIRA_API_TOKEN>
```

- Lệnh này chạy thẳng ở tầng Host (**không gửi lên LLM**) và bật cờ `recordInput: false` (**không lưu chuỗi token vào lịch sử chat**).
- `JIRA_API_TOKEN` được cất vào **kho mã hóa `credentials`** của DSH (`~/.dsh/.credentials.yaml`), còn URL & Email lưu tại `~/.dsh-jira-harness/.env`.
- Kiểm tra lại bất cứ lúc nào bằng:
  ```text
  /jira-auth status
  ```

#### Cách B — Dùng qua Terminal / CLI (hoặc cho môi trường CI / Headless)
Chạy lệnh sau (đọc token qua `stdin` bằng dấu `-` để không lưu token vào lịch sử gõ lệnh PowerShell/Bash):

```powershell
# PowerShell:
"<MA_JIRA_API_TOKEN>" | node D:\Harness\lib\cli.js auth set https://ten-cong-ty.atlassian.net bot@ten-cong-ty.com -

# Kiểm tra trạng thái:
node D:\Harness\lib\cli.js auth status
```

Hoặc tự tạo file `~/.dsh-jira-harness/.env` (`C:\Users\<tên-user>\.dsh-jira-harness\.env` trên Windows) theo Phần A của [`.env.example`](./.env.example).

---

## 3. Thiết lập GitHub CLI (`gh`)
Plugin không giữ `GITHUB_TOKEN` dạng văn bản mà ủy quyền cho `gh` CLI (lưu trong Windows Credential Manager / macOS Keychain):

```powershell
gh auth login
gh auth status
```
- Với môi trường team: dùng tài khoản bot kèm Fine-grained Personal Access Token chỉ có quyền **Contents: Read & Write** và **Pull requests: Read & Write** trên đúng các repo dự án đích (không cấp quyền merge vào `main` đã bật Branch Protection).

---

## 4. Thiết lập riêng cho từng Repo Dự án Đích (Tuỳ chọn, KHÔNG chứa Secret)

Nếu bạn làm việc trên nhiều dự án Jira khác nhau (ví dụ Repo A gắn với project `KAN`, Repo B gắn với project `PAY`), bạn có thể tạo file `<repo-đích>/.env` theo Phần B của [`.env.example`](./.env.example):

```dotenv
# File <repo-đích>/.env — KHÔNG ĐẶT JIRA_API_TOKEN Ở ĐÂY!
JIRA_DEFAULT_PROJECT=KAN
JIRA_REQUIRED_LABEL=ai-ready
JIRA_ALLOWED_TRANSITIONS=In Review
HARNESS_MAX_FIX_ROUNDS=3
```

> **Cơ chế bảo vệ tự động:** Nếu bạn vô tình để quên `JIRA_API_TOKEN=...` bên trong `<repo-đích>/.env`, hàm `resolveHarnessConfig()` sẽ **tự động bỏ qua không nạp khóa đó** và lệnh `/preflight` sẽ hiện cảnh báo `[WARN] repo .env secret` nhắc bạn chuyển khóa ra ngoài kho an toàn.

---

## 5. Kiểm tra Toàn diện trước khi Chạy

Đứng tại thư mục repo dự án đích và chạy:

```powershell
node D:\Harness\lib\cli.js preflight KAN-1
```
Hoặc ngay trong ô chat của DSH:
```text
/preflight KAN-1
```

Khi kết quả báo:
- `[PASS] env: JIRA_BASE_URL / JIRA_EMAIL / JIRA_API_TOKEN are set (token source: dsh-vault)` (hoặc `user-env`)
- `All required checks passed.`

Hệ thống của bạn đã sẵn sàng 100% ở chuẩn bảo mật Production để chạy `/ticket KAN-1`!
