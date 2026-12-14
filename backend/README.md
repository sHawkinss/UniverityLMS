# University-LMS — Backend API

REST API viết bằng **Node.js + Express 5 + MongoDB (Mongoose)** quản lý xác thực, phân quyền (`Administrator`, `Instructor`, `Student`), khóa học, tài liệu học tập, bài tập, bài kiểm tra (quiz), thông báo/nhắn tin, và **Worker đồng bộ bất đồng bộ** kết nối tới `ai-service` (RAG).

---

## 1. Yêu cầu môi trường

- **Node.js** `>= 20` (khuyến nghị `22` / `24`) và `npm`
- **MongoDB**:
  - Khuyến nghị **MongoDB Atlas** hoặc **MongoDB local chạy Replica Set**.
  - MongoDB standalone không hỗ trợ multi-document transaction cho luồng đổi mật khẩu / duyệt yêu cầu reset mật khẩu.
- **Python AI Service** (tùy chọn nếu chỉ test các module LMS không dùng AI; bắt buộc để lập chỉ mục tài liệu và chạy Student AI Assistant).

---

## 2. Cài đặt & Cấu hình

```powershell
cd backend
npm install
Copy-Item .env.example .env   # macOS/Linux: cp .env.example .env
```

Mở `backend/.env` và cập nhật các biến môi trường:

| Biến môi trường | Bắt buộc | Mặc định / Ví dụ | Mô tả |
|---|---|---|---|
| `PORT` | Không | `5000` | Cổng HTTP của Express API |
| `MONGO_URI` | **Có** | `mongodb://localhost:27017/UniversityLMS` | Chuỗi kết nối MongoDB |
| `MONGO_DB_NAME` | Không | `UniversityLMS` | Tên database MongoDB |
| `JWT_SECRET` | **Có** | Chuỗi ngẫu nhiên `>= 32` ký tự | Khóa ký JWT cho cookie phiên đăng nhập |
| `CLIENT_ORIGIN` | **Có** | `http://localhost:5173` | Origin được phép gọi CORS (có thể ngăn cách bằng dấu phẩy) |
| `NODE_ENV` | Không | `development` | Đặt `production` khi chạy sau HTTPS để bật Secure cookie |
| `AI_SERVICE_URL` | Khi dùng AI | `http://127.0.0.1:8001` | URL nội bộ của `ai-service` |
| `AI_INTERNAL_API_KEY` | Khi dùng AI | Chuỗi bí mật dùng chung | **Phải trùng khớp** với `ai-service/.env` |
| `AI_CONTROL_TIMEOUT_MS` | Không | `30000` | Timeout (ms) cho kiểm tra trạng thái / xóa vector |
| `AI_RAG_TIMEOUT_MS` | Không | `90000` | Timeout (ms) cho yêu cầu hỏi đáp RAG (đủ cho chế độ `advanced` trên CPU) |
| `AI_INGESTION_TIMEOUT_MS` | Không | `300000` | Timeout (ms) cho upload & lập chỉ mục tài liệu |

---

## 3. Khởi chạy Server

Để chạy bộ demo trên MongoDB local, khởi động MongoDB và đặt `MONGO_URI` trong `backend/.env` trỏ vào database local. Sau đó chạy lệnh sau trong `backend`.

```powershell
npm run seed
```

Lệnh nạp dữ liệu từ `seed-data/`, chép 12 PDF từ `seed-data/materials/` vào `private-materials.local/` và tạo index xác thực. Chạy seed với database demo riêng vì lệnh thay toàn bộ bản ghi trong các collection có dữ liệu mẫu. Khi thiếu `MONGO_URI`, lệnh seed kết nối tới MongoDB tại `127.0.0.1:27017`. Dùng MongoDB local chạy Replica Set nếu demo các thao tác cần transaction.

Nếu khởi tạo backend mà bỏ qua bộ seed, chạy migration tạo index xác thực:

```powershell
npm run migrate:auth
```

Khởi chạy chế độ phát triển (tự reload với `nodemon`):

```powershell
npm run dev
```

Hoặc chạy trực tiếp bằng Node:

```powershell
npm start
```

Kiểm tra server đang hoạt động:

```powershell
curl http://localhost:5000/api/health
```

---

## 4. Các nhóm API chính

- `GET /api/health` — Kiểm tra kết nối Backend và MongoDB.
- `/api/auth/*` — Đăng nhập, kiểm tra phiên (`/me`), đăng xuất, đổi mật khẩu, quên mật khẩu.
- `/api/admin/*` — Dashboard, quản lý người dùng, khóa học, ghi danh, duyệt đặt lại mật khẩu, thống kê.
- `/api/instructor/*` — Quản lý khóa học, tải lên/xóa tài liệu (tự động kích hoạt `aiSyncWorker`), bài tập, chấm điểm, quiz, thông báo, nhắn tin.
- `/api/student/*` — Khóa học đã ghi danh, tài liệu, nộp bài, làm quiz, thông báo, nhắn tin, tìm kiếm toàn cục, và **Course AI Assistant** (`/api/student/courses/:courseId/assistant/status`, `/ask`).

---

## 5. Chạy kiểm thử (Tests)

Các bộ test sử dụng `mongodb-memory-server` cô lập (không chạm vào database thật):

```powershell
# Chạy toàn bộ bộ test backend
npm test

# Chỉ chạy test xác thực
npm run test:auth

# Chỉ chạy test tích hợp AI Service (upload -> index -> RAG ask -> delete cleanup)
node --test tests/aiIntegrationApi.test.js
```

---

## 6. Lưu ý bảo mật & vận hành

- Khi `AI_SERVICE_URL` hoặc `AI_INTERNAL_API_KEY` chưa được cấu hình, các chức năng LMS khác (tải lên tài liệu, bài tập, quiz, quản trị) vẫn hoạt động bình thường; riêng tính năng AI Assistant sẽ báo chưa sẵn sàng.
- File tài liệu riêng tư của khóa học được lưu cục bộ trong `backend/private-materials.local/` (đã gitignore) và chỉ sinh viên ghi danh hợp lệ mới tải được.
- Không commit file `backend/.env` lên git.
