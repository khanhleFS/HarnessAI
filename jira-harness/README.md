# jira-harness (Claude Code plugin)

Đọc Jira ticket → phân tích spec → code + test → verify độc lập → push branch `ai/*` → mở PR → comment Jira.

## Thành phần
| Loại | File | Vai trò |
|---|---|---|
| Command | `commands/ticket.md` | `/jira-harness:ticket PROJ-123` - orchestrator toàn luồng |
| Command | `commands/fix-review.md` | `/jira-harness:fix-review 42` - sửa PR theo review |
| Subagent | `agents/spec-analyst.md` | Đánh giá ticket đủ rõ chưa (read-only) |
| Subagent | `agents/implementer.md` | Viết code + test |
| Subagent | `agents/verifier.md` | Chạy build/test độc lập, không sửa code |
| Skill | `skills/jira-ticket-workflow` | Quy ước branch/commit/PR, giới hạn, xử lý input không tin cậy |
| Hook | `hooks/guard.py` | Chặn push main/force, merge PR, đọc secret, sửa CI/.env, đổi remote |
| Script | `scripts/jira.py` | Client Jira Cloud (get/comment/transition có allowlist) |
| Script | `scripts/run-headless.sh` | Chạy headless cho orchestrator Java |

## Cài đặt cho team
1. Đẩy thư mục này lên một git repo của team (hoặc dùng làm marketplace nội bộ) rồi cài bằng lệnh plugin của Claude Code.
   Thử nhanh cục bộ: `claude --plugin-dir ./jira-harness`.
2. Đặt biến môi trường (dùng **bot account**, token quyền tối thiểu):
   ```
   JIRA_BASE_URL=https://yourco.atlassian.net
   JIRA_EMAIL=bot@yourco.com
   JIRA_API_TOKEN=...
   # tuỳ chọn
   JIRA_REQUIRED_LABEL=ai-ready          # chỉ làm ticket có label này
   JIRA_ALLOWED_TRANSITIONS="In Review"
   HARNESS_MAX_FIX_ROUNDS=3
   ```
3. Cần `gh auth login` (token chỉ push branch + tạo PR, không quyền merge), `python3`, `git`.
4. Bật branch protection cho `main` + bắt buộc review. Hook chỉ là lớp bảo vệ thứ hai, không thay thế cái này.

## Dùng
- Tương tác: trong repo đã clone, chạy `/jira-harness:ticket PROJ-123`.
- Tự động: orchestrator Java gọi `scripts/run-headless.sh PROJ-123` (cwd = repo clone, **chạy trong container**),
  đọc JSON kết quả, và dùng Docker/network allowlist để giới hạn.

## Ghi chú / việc cần kiểm tra khi triển khai
- Jira: script dùng REST v2 của **Jira Cloud** (Basic auth email+API token). Server/DC cần đổi sang PAT Bearer.
  Có thể thay bằng Atlassian MCP server nếu nhóm đã dùng.
- Cờ CLI (`--plugin-dir`, `--max-turns`, `--allowedTools`, `--output-format`) và hành vi slash command ở chế độ `-p`
  có thể đổi giữa các bản Claude Code: kiểm tra `claude --help` và docs. `run-headless.sh` nhúng nội dung command vào prompt
  để không phụ thuộc slash command.
- Hook `guard.py` là heuristic regex, không phải sandbox. Vẫn cần container, network allowlist và token quyền tối thiểu.
- Thêm `CLAUDE.md` vào từng repo đích (lệnh build/test, convention) - ảnh hưởng lớn nhất đến chất lượng.
