# jira-harness (Claude Code plugin)

Đọc Jira ticket → phân tích spec → code + test → verify độc lập → push branch `ai/*` → mở draft PR → comment Jira.

## Thành phần
| Loại | File | Vai trò |
|---|---|---|
| Command | `commands/ticket.md` | `/jira-harness:ticket PROJ-123` - orchestrator toàn luồng |
| Command | `commands/fix-review.md` | `/jira-harness:fix-review 42` - sửa PR theo review (chỉ PR của bot) |
| Subagent | `agents/spec-analyst.md` | Đánh giá ticket đủ rõ chưa (read-only) |
| Subagent | `agents/implementer.md` | Viết code + test |
| Subagent | `agents/verifier.md` | Chạy `scripts/verify.sh`, không sửa code |
| Skill | `skills/jira-ticket-workflow` | Quy ước branch/commit/PR, giới hạn, xử lý input không tin cậy |
| Hook | `hooks/guard.py` | Chặn push main/force, merge PR, đọc secret, sửa CI, `gh api` ghi, tải-rồi-chạy script |
| Script | `scripts/jira.py` | Client Jira Cloud (get/comment/transition, validate key, retry 429/5xx, dedupe, idempotent) |
| Script | `scripts/verify.sh` | Entry point cố định cho verifier (mvn/gradle/npm/pytest) |
| Script | `scripts/ticket_lock.py` | Lock theo ticket (một run/ticket; stale sau 120 phút) |
| Script | `scripts/run-headless.sh` | Chạy headless cho orchestrator Java |
| Test | `tests/` | Test cho guard, jira.py và lock (stdlib, không cần cài gì) |

## Cài đặt cho team

**Từ marketplace (khuyến nghị khi chia sẻ):**
1. Push repo này lên GitHub (public, hoặc private nhưng người dùng phải có quyền).
2. Người dùng chạy:
   ```
   /plugin marketplace add khanhleFS/HarnessAI
   /plugin install jira-harness@harness-ai
   ```
   Hoặc bằng CLI: `claude plugin marketplace add khanhleFS/HarnessAI` rồi
   `claude plugin install jira-harness@harness-ai`.
3. Cập nhật: `/plugin marketplace update` + `/plugin update jira-harness@harness-ai` (cần restart).

**Dev cục bộ:** `claude --plugin-dir ./jira-harness` (không cần marketplace, nhưng chỉ trên máy bạn).
Trước khi publish: `claude plugin validate .` và `claude plugin validate ./jira-harness`.

**Biến môi trường** (dùng **bot account**, token quyền tối thiểu):
```
JIRA_BASE_URL=https://yourco.atlassian.net
JIRA_EMAIL=bot@yourco.com
JIRA_API_TOKEN=...
# tuỳ chọn
JIRA_REQUIRED_LABEL=ai-ready          # chỉ làm ticket có label này
JIRA_ALLOWED_TRANSITIONS="In Review"  # mặc định cũng là "In Review"
HARNESS_MAX_FIX_ROUNDS=3
HARNESS_MAX_TURNS=60
```
4. Cần `gh auth login` (token chỉ push branch + tạo PR, không quyền merge), `python3`, `git`.
   Trên Linux container có sẵn `python3`; trên Windows, hook gọi `python3` nên cần alias hoặc dùng WSL/container.
5. Bật branch protection cho `main` + bắt buộc review. Hook chỉ là lớp bảo vệ thứ hai, không thay thế cái này.

## Dùng
- Tương tác: trong repo đã clone, chạy `/jira-harness:ticket PROJ-123`.
- Tự động: orchestrator gọi `scripts/run-headless.sh PROJ-123` (cwd = repo clone, **chạy trong container**),
  đọc JSON kết quả, và dùng Docker/network allowlist để giới hạn.

## Kiểm thử
```bash
python3 tests/test_guard.py        # bảng lệnh chặn/cho phép + hook contract
python3 tests/test_jira.py         # validate key, ADF flatten, dedupe, transition idempotent
python3 tests/test_ticket_lock.py  # lock, stale takeover, không ghi vào repo
```
Cả ba dùng stdlib, không cần pip install. Chạy trước khi tin guard sau bất kỳ thay đổi nào.

## Guardrails: chặn gì và không chặn gì
Guard chặn (đã có test):
- `git push` lên `main/master/develop/release`, force/delete/mirror/all/tags/`--no-verify`
- push khi đang ở branch không phải `ai/*`
- `git commit` trên branch bảo vệ
- đổi git remote, `git config --global`, đổi alias
- `sed -i`/`tee`/`cp`/redirect... vào `.github/workflows`, `.git/`, `.claude/`, chính `hooks/guard.py`
- đọc `.env`, `.ssh/`, `.aws/`, `.npmrc`, `.netrc`, `.git-credentials`, `id_rsa`
- `printenv`, `env`, tham chiếu `$JIRA_API_TOKEN`/`$GITHUB_TOKEN`...
- `gh pr merge/close`, `gh api` ghi (chỉ cho GET/HEAD), `gh auth token`
- `rm -rf /`, `/*`, `$HOME`, `--no-preserve-root`
- `curl|sh`, tải file rồi `bash <file>` trong cùng lệnh

Guard **không** phải sandbox: nó là regex trên lệnh Bash do model sinh. Vẫn phải chạy trong container,
token quyền tối thiểu, branch protection, và network allowlist. Guard fail-open khi gặp lỗi nội bộ
(có in cảnh báo ra stderr) nên đừng coi nó là hàng rào duy nhất.

## Ghi chú / việc cần kiểm tra khi triển khai
- Jira: script dùng REST v2 của **Jira Cloud** (Basic auth email+API token). Server/DC cần đổi sang PAT Bearer.
  `description`/`body` được flatten cả dạng string lẫn ADF nên chịu được tenant trả ADF.
- Comment có dedupe theo nội dung (tắt bằng `JIRA_COMMENT_DEDUPE=0`); transition kiểm tra status hiện tại
  trước khi đổi, nên chạy lại không lỗi.
- Cờ CLI (`--plugin-dir`, `--max-turns`, `--allowedTools`, `--output-format`, `--draft`) và hành vi slash command
  ở chế độ `-p` có thể đổi giữa các bản Claude Code: kiểm tra `claude --help` và docs.
- Mỗi ticket nên map tới đúng một repo (config `project/component -> repoUrl`); hiện command giả định cwd là repo đích.
- Cost control: `--max-turns` chỉ chặn số vòng, không chặn chi phí. Với chạy tự động, cho container gọi LLM
  qua proxy nội bộ (virtual key theo run, `max_budget`, kill switch) thay vì nhét API key thật vào container.
- Thêm `CLAUDE.md` vào từng repo đích (lệnh build/test, convention) - ảnh hưởng lớn nhất đến chất lượng.
