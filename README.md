# dsh-jira-harness (DeepSeek Harness Plugin)

Plugin native **TypeScript / Cordis** cho **DeepSeek Harness (`dsh`)**:
Đọc Jira ticket → phân tích spec → code + test → verify độc lập → push branch `ai/*` → mở draft PR → comment & chuyển trạng thái Jira.

Không còn phụ thuộc `python3` hay shell hook rời: toàn bộ Jira client, ticket lock, preflight, trình chạy verify và lớp bảo vệ **monotonic tool guard** đều chạy trực tiếp trên runtime Node.js / Cordis của DeepSeek Harness (hỗ trợ cả Windows, Linux và macOS).

---

## Thành phần trong Plugin

| Loại trong DSH | Định danh | Vai trò |
|---|---|---|
| **Cordis Plugin** | `dsh-jira-harness` (`src/index.ts`) | Entry point chuẩn Cordis (`name`, `inject`, `Config`, `apply`) + manifest `dsh.bundle.patch` |
| **Monotonic Guard** | `ctx.tools.guard(...)` (`src/guard.ts`) | Chặn không thể ghi đè đối với lệnh `bash`, `write_file`/`edit_file`, `read_file` nguy hiểm (push `main`/force, merge PR, đọc `.env`/SSH key, sửa CI/guard, `gh api` ghi, `curl\|sh`...) |
| **Tool** | `jira_get` | Đọc Jira ticket (kiểm tra `JIRA_REQUIRED_LABEL`, flatten ADF description, linked issues, comments) |
| **Tool** | `jira_search` | Tìm Jira tickets theo JQL hoặc project/label/status, kèm kiểm tra dependency blocker chưa xong |
| **Tool** | `jira_create` | Tạo Jira ticket/Epic (chống trùng theo summary, gắn label `ai-ready`, gán parent Epic & link `Blocks`) |
| **Tool** | `jira_comment` | Đăng comment lên Jira kèm prefix `[dsh-jira-harness]` và chống trùng lặp (idempotent dedupe) |
| **Tool** | `jira_transition` | Chuyển trạng thái Jira theo allowlist (`JIRA_ALLOWED_TRANSITIONS`, mặc định `In Review`), idempotent |
| **Tool** | `ticket_lock` | Lock nguyên tử theo từng ticket bên ngoài repo (`~/.dsh-jira-harness/locks`), tự thu hồi lock treo sau 120 phút |
| **Tool** | `verify_repo` | Entry point cố định chạy kiểm tra repo (`mvn -B -q verify`, `gradlew --quiet check`, `npm test` + `npm run build`, `pytest`) |
| **Tool** | `jira_preflight` | Kiểm tra read-only toàn diện trước khi chạy thật (env, Jira auth, ticket label, acceptance criteria, transitions, git, `gh auth`) |
| **User Skill (`/`)** | `/plan-prd` (`skills/plan-prd/SKILL.md`) | Phân rã tài liệu PRD thành danh sách ticket có Acceptance Criteria & phụ thuộc, cho bạn duyệt rồi đẩy lên Jira |
| **User Skill (`/`)** | `/run-backlog` (`skills/run-backlog/SKILL.md`) | Chạy vòng lặp tuần tự lấy các ticket `ai-ready` chưa bị block trong backlog và thực thi trọn luồng `/ticket` |
| **User Skill (`/`)** | `/ticket` (`skills/ticket/SKILL.md`) | Slash workflow điều phối trọn luồng từ đọc ticket → `jira-spec-analyst` → `jira-implementer` → `jira-verifier` → Draft PR → cập nhật Jira |
| **User Skill (`/`)** | `/fix-review` (`skills/fix-review/SKILL.md`) | Slash workflow sửa PR theo review comments (chỉ nhận PR do bot tạo trên nhánh `ai/*`) |
| **Model Skill** | `jira-ticket-workflow` (`skills/jira-ticket-workflow/SKILL.md`) | Bộ quy ước đặt tên branch/commit/PR, giới hạn vòng sửa, xử lý untrusted input và phân tách 4 Agent Presets |
| **Agent Preset** | `jira-prd-planner` (`agent-presets/jira-prd-planner/`) | Subagent **100% READ-ONLY** đọc PRD + repo + backlog hiện có để tách thành các ticket nhỏ có phụ thuộc & Acceptance Criteria |
| **Agent Preset** | `jira-spec-analyst` (`agent-presets/jira-spec-analyst/`) | Subagent **100% READ-ONLY** (`preset.yml` + `agent.cordis.yml` + `ROLE.md`): khóa cứng quyền sửa file, lệnh shell ghi và Jira write bằng `ctx.tools.restrict` + `ctx.tools.guard` |
| **Agent Preset** | `jira-implementer` (`agent-presets/jira-implementer/`) | Subagent viết code + test trên nhánh `ai/*`: khóa quyền `git commit`, `git push`, `gh pr create` và Jira/lock tools |
| **Agent Preset** | `jira-verifier` (`agent-presets/jira-verifier/`) | Subagent **100% READ-ONLY** kiểm chứng độc lập: khóa quyền sửa file & git write, chạy `verify_repo` và đối chiếu Acceptance Criteria |
| **UI Command (`/`)** | `/preflight <PROJ-123>` | Lệnh chạy trực tiếp không tốn LLM token để kiểm tra môi trường & ticket |
| **UI Command (`/`)** | `/ticket-lock <action> <KEY>` | Kiểm tra / lấy / nhả lock trực tiếp ngay trong giao diện DSH (`status`, `acquire`, `release`) |
| **UI Command (`/`)** | `/install-presets` | Cài đặt 3 Agent Presets vào `~/.dsh/.agent-presets/` ngay từ giao diện DSH |
| **Repo Guidance** | `AGENTS.md` & `templates/AGENTS.target-repo.md` | Hướng dẫn chuẩn cho coding agent trên repo này và mẫu `AGENTS.md` để chép sang các repo dự án đích |
| **CLI** | `dsh-jira-harness` (`src/cli.ts`) | Tiện ích dòng lệnh chạy `preflight`, `jira`, `lock`, `verify`, `install-presets`, `presets`, và `headless` |

---

## Cài đặt & Sử dụng với DeepSeek Harness (`dsh`)

### 1. Chuẩn bị & Build

Yêu cầu **Node.js >= 22.6** (khuyến nghị Node 22 LTS hoặc Node 24), `git`, và `gh` (GitHub CLI).

```bash
npm install
npm run build
```

### 2. Cài vào Profile & Cài đặt 3 Agent Presets của DeepSeek Harness

```bash
# Cài bundle plugin vào profile mặc định hoặc profile web/desktop/headless
dsh plugin --profile web add .

# Cài đặt 3 Agent Presets (jira-spec-analyst, jira-implementer, jira-verifier) vào ~/.dsh/.agent-presets/
node lib/cli.js install-presets
# (hoặc gõ /install-presets ngay bên trong phiên DSH)
```

> Khi đem chạy trên repo dự án đích, hãy sao chép mẫu `templates/AGENTS.target-repo.md` thành `AGENTS.md` ở gốc repo đích để cung cấp lệnh build/test chính xác.

### 3. Chế độ Dev (Hot-load trực tiếp từ TypeScript, không cần build lại)

Chỉnh đường dẫn tuyệt đối trong `cordis.dev.patch.yml` nếu cần, sau đó chạy:

```bash
npx @deepseek-ai/dsh web --patch ./cordis.dev.patch.yml
```

### 4. Cấu hình Kết nối Jira An toàn (Ngoài Repo Đích — xem chi tiết tại [`ENV-SETUP.md`](./ENV-SETUP.md))

Để chống lộ khóa qua tiến trình chạy test, **`JIRA_API_TOKEN` được lưu bên ngoài mọi thư mục repo dự án đích** (nếu đặt nhầm trong `<repo-đích>/.env`, plugin sẽ tự động bỏ qua và cảnh báo khi chạy `/preflight`):

```text
# Cách 1 (Trong DSH Desktop — lưu vào kho mã hóa DSH, không ghi lịch sử chat):
/jira-auth set https://yourco.atlassian.net bot@yourco.com <JIRA_API_TOKEN>
/jira-auth status
```

```bash
# Cách 2 (Từ Terminal / CLI — lưu vào ~/.dsh-jira-harness/.env với quyền 0600):
node lib/cli.js auth set https://yourco.atlassian.net bot@yourco.com <JIRA_API_TOKEN>
```

Ở từng repo dự án đích (`<repo-đích>/.env`), bạn chỉ cần đặt các quy tắc **không nhạy cảm** (nếu muốn ghi đè mặc định):

```dotenv
JIRA_DEFAULT_PROJECT=KAN
JIRA_REQUIRED_LABEL=ai-ready
JIRA_ALLOWED_TRANSITIONS=In Review
HARNESS_MAX_FIX_ROUNDS=3
```

---

## Quy trình Chạy Thực tế

### Kiểm tra Preflight (Read-only, không tốn token)
Trong phiên DSH Web / TUI:
```text
/preflight DEMO-1
```
Hoặc từ terminal tại repo đích:
```bash
node D:/Harness/lib/cli.js preflight DEMO-1
```

### Phân rã PRD thành Jira Tickets (có bước duyệt)
```text
/plan-prd PRD.md KAN
```

### Chạy Loop Tự động Toàn bộ Backlog
```text
/run-backlog KAN 5
```
Hoặc từ terminal:
```bash
node lib/cli.js loop KAN --max 5
```

### Làm trọn một Jira Ticket (Interactive)
Mở DeepSeek Harness tại thư mục repo đích và gõ:
```text
/ticket DEMO-1
```

### Sửa PR theo Review
```text
/fix-review 42
```

### Chạy Tự động / Headless (CI hoặc Container)
```bash
# Qua CLI tích hợp sẵn (gọi dsh --profile headless --patch cordis.patch.yml --approval-policy never)
node /path/to/dsh-jira-harness/lib/cli.js headless PROJ-123 --json

# Hoặc qua wrapper script trên Linux/container
/path/to/dsh-jira-harness/scripts/run-headless.sh PROJ-123
```

### Chạy trong Container Sandbox (Tầng 3 — OS Isolation)

Chạy `dsh` + `dsh-jira-harness` bên trong container non-root (`node`) để cô lập `.env`, `~/.ssh`, `~/.aws` và tài nguyên máy chủ ở tầng hệ điều hành:

```bash
# Build image (một lần)
docker build -t dsh-jira-harness:latest .

# Linux / macOS
./scripts/run-container.sh PROJ-123 /path/to/target-repo --env-file ./bot.env

# Windows PowerShell
.\scripts\run-container.ps1 -Key PROJ-123 -RepoPath D:\path\to\target-repo -EnvFile .\bot.env
```

Wrapper container áp dụng sẵn:
- Chạy bằng user non-root `node`, `--cap-drop=ALL`, `--security-opt=no-new-privileges:true`, `--pids-limit=256`, giới hạn `--memory` / `--cpus`.
- Chỉ mount repo đích vào `/workspace`, tự động che (mask) file `.env` trong repo thành read-only rỗng, và **không** mount `~/.ssh`, `~/.aws`, `~/.npmrc` hay `~/.gitconfig`.
- Chỉ truyền các biến môi trường bot tối thiểu theo allowlist (`DEEPSEEK_API_KEY`, `JIRA_*`, `GH_TOKEN`/`GITHUB_TOKEN`, `HARNESS_*`, `GIT_AUTHOR_*`, `GIT_COMMITTER_*`).

---

## Kiểm thử (Unit + Integration Tests với Cordis Runtime thật)

```bash
npm test
npm run typecheck
npm run build
```

Bộ test kiểm tra:
- **Monotonic Guard (`tests/guard.test.ts`)**: Toàn bộ bảng lệnh nguy hiểm/hợp lệ trên nhánh `ai/*` và `main`, đường dẫn Windows/POSIX, chặn đọc `.env` & SSH key nhưng cho phép `.env.example`.
- **Jira Client (`tests/jira.test.ts`)**: Validate issue key, chống path traversal, flatten ADF, dedupe comment, idempotent transition, redaction outbound comments.
- **Ticket Lock (`tests/ticket-lock.test.ts`)**: Chu kỳ acquire/release, cô lập theo ticket, thu hồi stale lock và dead-PID lock, không ghi bẩn vào repo.
- **Redaction, Config & Verify (`tests/redact-config-verify.test.ts`)**: Redact secret patterns, `sanitizeChildEnv()`, cô lập `.env` theo repo không mutate `process.env`, containment cho `verifyRepo()`.
- **Agent Presets & Roles (`tests/presets.test.ts`)**: Kiểm tra 3 bundled presets (`jira-spec-analyst`, `jira-implementer`, `jira-verifier`), installer và quyền runtime từng role trong Cordis.
- **Cordis Plugin Integration (`tests/plugin.test.ts`)**: Mount plugin thật vào `Context` của `@deepseek-ai/cordis` cùng `ToolRegistry`, `SkillService`, `CommandService` để xác nhận đầy đủ tools, skills, commands và guard hoạt động end-to-end.

---

## Guardrails: Chặn gì và Lưu ý Bảo mật

`ctx.tools.guard` của `dsh-jira-harness` là **monotonic denial guard** (không plugin nào phía sau có thể ghi đè thành allow):
- Chặn `git push` lên `main`/`master`/`develop`/`release`/`production`/`prod`, chặn `--force`, `--force-with-lease`, `--delete`, `--mirror`, `--all`, `--tags`, `--no-verify`.
- Chặn `git push` khi nhánh hiện tại không bắt đầu bằng `ai/`.
- Chặn `git commit` trực tiếp trên nhánh bảo vệ.
- Chặn đổi `git remote`, `git config --global/--system`, `alias.*`.
- Chặn đọc/ghi `.env`, `.ssh/`, `.aws/`, `.npmrc`, `.netrc`, `.git-credentials`, `id_rsa`/`id_ed25519` (cho phép `.env.example`/`.sample`/`.template`).
- Chặn `printenv`, `env`, tham chiếu `$JIRA_API_TOKEN`, `$DEEPSEEK_API_KEY`, `$GITHUB_TOKEN`...
- Chặn sửa `.github/workflows/`, `.gitlab-ci.yml`, `Jenkinsfile`, `.git/`, `.claude/`, `.dsh/`, `src/guard.ts`, `cordis.patch.yml` (trừ khi bật `HARNESS_ALLOW_CI_EDIT=1`).
- Chặn `gh pr merge/close/reopen`, `gh auth token`, `gh api` ghi (chỉ cho phép `GET`/`HEAD`).
- Chặn `rm -rf /`, `/*`, `~`, `$HOME`, `--no-preserve-root`, và `curl|sh` / tải-rồi-chạy script.

> **Lưu ý**: Guard kiểm tra ở tầng tool call, không thay thế OS container sandbox. Khi chạy headless tự động, vẫn nên chạy trong container quyền tối thiểu, bật GitHub branch protection cho `main`, và dùng token bot không có quyền merge PR.
