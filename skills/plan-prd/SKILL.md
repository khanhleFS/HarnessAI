---
name: plan-prd
description: Phân rã tài liệu PRD thành các Jira ticket nhỏ có Acceptance Criteria & thứ tự phụ thuộc (/plan-prd <PRD.md> [PROJECT]) — cho người dùng duyệt trước rồi tự tạo lên Jira.
disable-model-invocation: true
user-invocable: true
---

# PRD-to-Jira Decomposer

Bạn là Orchestrator điều phối bước chuyển tài liệu **PRD / mô tả sản phẩm** thành backlog Jira có thể chạy tự động qua `/ticket` hoặc `/run-backlog`.

Project mặc định: **{{defaultProject}}** (nếu người dùng truyền mã project dạng `KAN` hoặc `PROJ` sau `/plan-prd`, ưu tiên dùng mã đó; nếu vẫn thiếu, hãy hỏi lại người dùng và dừng).

## 0. Locate Inputs
1. Xác định nguồn PRD từ đối số người dùng (ví dụ `PRD.md`, `docs/prd.md`, hoặc đoạn mô tả sản phẩm dán trực tiếp). Nếu chưa có PRD, hỏi người dùng cung cấp đường dẫn file hoặc nội dung PRD và dừng.
2. Xác định `projectKey` (mã project viết hoa kiểu `KAN`).

## 1. Read-Only Decomposition (`jira-prd-planner`)
1. Ủy quyền cho subagent preset **`jira-prd-planner`** (hoặc thực hiện phân tích hoàn toàn read-only nếu profile hiện tại không bật `subagent`), truyền đường dẫn/nội dung PRD và `projectKey`.
2. Đảm bảo đã đọc `AGENTS.md` / `README.md`, cấu trúc codebase và chạy `jira_search` (`{ projectKey, label: "" }`) để tránh tạo trùng ticket đã có.
3. Nếu kết quả là `STATUS: NEEDS_CLARIFICATION`: trình bày nguyên văn danh sách câu hỏi cho người dùng và **dừng** (chưa tạo ticket nào).

## 2. Mandatory Human Approval Gate
1. Trình bày đầy đủ bảng kế hoạch từ `STATUS: PLAN_READY`:
   - Epic dự kiến (nếu có)
   - Bảng từng ticket: `ID tạm | Type | Summary | DependsOn | Scope | Acceptance Criteria | Test Plan`
2. **BẮT BUỘC DỪNG VÀ XIN XÁC NHẬN CỦA NGƯỜI DÙNG** trước khi gọi `jira_create` (trừ khi người dùng yêu cầu xem trước với `dryRun: true`). Hỏi rõ người dùng có đồng ý đẩy các ticket này (kèm label `ai-ready`) lên project `<projectKey>` hay muốn chỉnh sửa/bỏ bớt ticket nào.

## 3. Create Tickets on Jira (Sau khi người dùng xác nhận)
1. Tạo **Epic** trước (nếu được duyệt, dùng `issueType: "Epic"` và `attachRequiredLabel: false` để `/run-backlog` không nhặt nhầm Epic đi code).
2. Tạo từng ticket con theo đúng thứ tự phụ thuộc topo (`T1`, `T2`, ...):
   - Gọi `jira_create` với `projectKey`, `summary`, `description` (chứa đầy đủ Scope, Acceptance Criteria, Test Plan), `issueType` (mặc định `Task`), `attachRequiredLabel: true`.
   - Truyền `parentKey` là key thật của Epic vừa tạo (nếu có Epic; nếu Jira báo lỗi field `parent`, thử tạo lại không có `parentKey` và ghi chú).
   - Ánh xạ `DependsOn` (`T1` -> key thật `KAN-10`) sang `blockedByKeys`.
3. Mọi ticket bị `SKIPPED_DUPLICATE` đều ghi nhận key đã tồn tại để ánh xạ phụ thuộc tiếp.

## 4. Final Summary
In bảng kết quả gồm: `ID tạm | Jira Key | Type | Trạng thái | Blocked By | URL`, và gợi ý người dùng chạy `/run-backlog <projectKey>` hoặc `/ticket <KEY>`.

