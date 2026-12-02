# Ghi chú: file nào không push lên được

Kiểm tra ngày 2026-12-02 trên `D:\Harness`.

## 1. Kết luận nhanh

- Repo đã `git init` nhưng **chưa có commit nào** (`master` chưa có commit) và **chưa cấu hình remote**.
  => Hiện tại `git push` không đẩy được file nào, không phải do file lỗi mà do chưa có remote + chưa có commit.
  Lỗi điển hình: `fatal: No configured push destination` hoặc `src refspec master does not match any`.
- Sau khi thêm remote và commit lần đầu, sẽ có **85 file mã nguồn (~0.3 MB)** được đẩy lên
  (86 nếu tính cả file ghi chú này).
- Không có file nào vượt giới hạn 100 MB của GitHub trong tập sẽ push.
- Không phát hiện secret/API key hard-code.

## 2. File KHÔNG push (đã bị `.gitignore` chặn)

| Đường dẫn | Kích thước | Lý do |
|---|---|---|
| `frontend/node_modules/` | 6.996 file / 114.7 MB | thư viện cài lại bằng `npm ci` |
| `frontend/dist/` | 3 file / 0.66 MB | build output của Vite |
| `backend/target/` | 73 file / 0.3 MB | build output của Maven |
| `data/` | 2 file / 0.79 MB | H2 database + log chạy thật (`harness-db.mv.db`, `harness-api.log`) |
| `.env`, `.env.*` | — | biến môi trường/secret; chỉ giữ `.env.example` |
| `*.log` | — | log |
| `.idea/`, `backend/.idea/`, `*.iml` | 12 file | cấu hình IDE theo máy (vừa bổ sung vào `.gitignore`) |

Tổng phần bị chặn: ~117 MB, chủ yếu là `node_modules`.

## 3. File cần xem lại trước khi push

- `frontend/pages/DashboardPage.tsx`: chỉ chứa chữ `placeholder`, không được import ở đâu
  (code thật nằm ở `frontend/src/pages/DashboardPage.tsx`). Nên xoá hoặc bỏ vào `src/`.
- Nếu muốn chia sẻ cấu hình IDE cho team thì bỏ 2 dòng `.idea/` và `*.iml` trong `.gitignore`.

## 4. Lệnh push lần đầu

```powershell
git remote add origin <URL_REPO>
git add -A
git commit -m "chore: initial commit"
git push -u origin master
```
