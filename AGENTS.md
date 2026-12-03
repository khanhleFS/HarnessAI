# AGENTS.md — `dsh-jira-harness`

Tài liệu hướng dẫn dành cho coding agents (DeepSeek Harness `dsh`, subagents và lập trình viên) khi làm việc trực tiếp trên repository `dsh-jira-harness` này.

> Nếu bạn đang đem `dsh-jira-harness` đi chạy trên **repo dự án đích**, hãy sao chép file mẫu `templates/AGENTS.target-repo.md` sang `AGENTS.md` ở gốc repo đích đó và điền lệnh build/test thực tế của dự án.

---

## 1. Lệnh Build, Typecheck & Test Chuẩn

Luôn chạy cả 3 lệnh dưới đây trước khi kết thúc thay đổi:

```bash
npm run typecheck   # Kiểm tra kiểu TypeScript nghiêm ngặt (tsc --noEmit)
npm run build       # Biên dịch src/ sang lib/ kèm .d.ts
npm test            # Chạy toàn bộ unit + Cordis integration tests (node:test)
```

Kiểm tra nhanh qua entry point `verify_repo` của chính plugin:

```bash
node lib/cli.js verify
```

---

## 2. Cấu trúc Kiến trúc

| Đường dẫn | Vai trò |
|---|---|
| `src/index.ts` | Entry point Cordis chính (`name`, `inject`, `Config`, `apply`) |
| `src/config.ts` | Schema `@deepseek-ai/schemastery` + parser `.env` thuần (`parseDotenvFile` không chạm `process.env`) + tách `~/.dsh-jira-harness/.env` khỏi `<repo>/.env` |
| `src/secrets.ts` | Kết nối kho mã hóa `ctx.get('credentials')` của DSH (`dsh-jira-harness/jira-token`) và quản lý `~/.dsh-jira-harness/.env` (`0o600`) |
| `src/tools.ts` | Đăng ký 8 native DSH tools (`jira_get`, `jira_search`, `jira_create`, `jira_comment`, `jira_transition`, `ticket_lock`, `verify_repo`, `jira_preflight`) + global monotonic guard |
| `src/guard.ts` | Global monotonic `ToolGuard` chặn push/commit nhánh bảo vệ, đọc `.env`/SSH key, sửa CI/guard/preset, `gh pr merge`, `gh api` ghi, `curl\|sh` |
| `src/skills.ts` | Loader đọc frontmatter + nội dung từ `skills/*/SKILL.md` và đăng ký vào `ctx.skills` |
| `skills/*/SKILL.md` | Nội dung Markdown độc lập cho `jira-ticket-workflow`, `/plan-prd`, `/run-backlog`, `/ticket`, `/fix-review` |
| `src/roles/*.ts` | 4 scoped Cordis role plugins (`prd-planner`, `spec-analyst`, `implementer`, `verifier`) áp dụng `PERSONA_SECTION`, `ctx.tools.restrict` và scoped `ctx.tools.guard` |
| `agent-presets/*/` | 4 bộ DSH Agent Presets chuẩn (`preset.yml`, `agent.cordis.yml`, `ROLE.md`) cho `@deepseek-ai/dsh-agent-presets` |
| `src/presets.ts` | Tiện ích liệt kê & cài đặt 4 Agent Presets vào `~/.dsh/.agent-presets/` |
| `src/commands.ts` | Slash commands không tốn token: `/preflight`, `/ticket-lock`, `/install-presets` |
| `src/cli.ts` | CLI `dsh-jira-harness` (`preflight`, `jira`, `lock`, `verify`, `install-presets`, `presets`, `headless`, `loop`) |
| `templates/AGENTS.target-repo.md` | Mẫu `AGENTS.md` để đặt vào các repo dự án đích khi triển khai cho team |

---

## 3. Bất biến Bảo mật & Quy ước Code

1. **Không thêm runtime dependency ngoài chuẩn Node.js & peer `@deepseek-ai/*`**: HTTP tới Jira Cloud dùng `fetch` có sẵn của Node >= 22.6; test dùng `node:test` + `node:assert/strict`.
2. **Giữ tương thích kép TypeScript (Dev trực tiếp & Build `lib/`)**:
   - Dùng đuôi `.ts` cho các relative imports trong `src/` (để Node >= 22.6 chạy trực tiếp `src/index.ts` qua `cordis.dev.patch.yml`, đồng thời `tsconfig.build.json` với `rewriteRelativeImportExtensions: true` tự đổi sang `.js` khi build vào `lib/`).
3. **Không làm yếu Guardrails**:
   - Mọi thay đổi ở `src/guard.ts` hoặc `src/roles/*.ts` bắt buộc phải đi kèm test trong `tests/guard.test.ts` hoặc `tests/presets.test.ts`.
   - `jira-prd-planner`, `jira-spec-analyst` và `jira-verifier` phải luôn giữ trạng thái **100% READ-ONLY** ở tầng runtime (`ctx.tools.restrict` + `ctx.tools.guard`), không phụ thuộc lời dặn trong prompt.
   - `jira-implementer` không bao giờ được cấp quyền `git commit`, `git push`, `gh pr create`, `jira_create`, `jira_comment`, `jira_transition` hoặc `ticket_lock`.
4. **Sửa Prompt không cần sửa Code**:
   - Nội dung hướng dẫn quy trình nằm tại `skills/*/SKILL.md`; nội dung persona từng vai trò nằm tại `agent-presets/*/ROLE.md`.
