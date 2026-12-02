# AGENTS.md (Mẫu cho Repository Đích chạy `dsh-jira-harness`)

<!-- Sao chép file này thành AGENTS.md ở thư mục gốc của từng repo dự án mà bot sẽ xử lý Jira ticket. -->

## 1. Tổng quan Dự án
- **Tên dịch vụ / repo**: `<điền tên dự án>`
- **Ngôn ngữ / Framework**: `<ví dụ: Java 21 + Spring Boot / TypeScript + React / Python 3.12>`
- **Nhánh mặc định**: `main`

## 2. Lệnh Build, Lint & Test Chính xác
<!-- Verifier chạy verify_repo tự động; điền rõ nếu dự án có lệnh đặc thù -->
- **Chạy toàn bộ test**: `<ví dụ: mvn -B verify  |  npm test  |  pytest -q>`
- **Chạy một file test đơn lẻ (cho Implementer lặp nhanh)**: `<ví dụ: mvn test -Dtest=OrderServiceTest  |  npx vitest run src/order.test.ts>`
- **Build / Typecheck / Lint**: `<ví dụ: npm run build && npm run lint>`

## 3. Quy ước Kiến trúc & Code Style
- Cấu trúc thư mục chính:
  - `<src/...>`: logic nghiệp vụ
  - `<tests/...>`: unit & integration tests
- Quy tắc bắt buộc:
  - Không thay đổi cấu hình CI/CD (`.github/workflows/`), file migration DB đã phát hành, hoặc biến môi trường mẫu nếu ticket không yêu cầu rõ.
  - Mọi bug fix phải có regression test tái hiện lỗi trước khi sửa.
  - Giữ diff tối giản, đúng phạm vi Jira ticket; không format lại các file không liên quan.
