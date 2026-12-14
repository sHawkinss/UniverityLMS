# University-LMS — Frontend

Ứng dụng giao diện web của **University-LMS** xây dựng bằng **React 19 + Vite + React Router**, kết nối trực tiếp với Node.js Backend qua same-origin proxy `/api` và xác thực bằng cookie `HttpOnly`.

---

## 1. Yêu cầu môi trường

- **Node.js** `>= 20` và `npm`
- **Backend API** đang chạy tại `http://localhost:5000` (xem [`backend/README.md`](../backend/README.md))

---

## 2. Cài đặt & Khởi chạy

```powershell
cd frontend
npm install
Copy-Item .env.example .env   # macOS/Linux: cp .env.example .env
npm run dev
```

Mở trình duyệt tại **`http://localhost:5173`**.

- Vite tự động proxy `/api`, `/demo-assets`, và `/uploads` sang `http://localhost:5000`.
- Để đổi cổng dev server: `npm run dev -- --port 5174` (nhớ cập nhật `CLIENT_ORIGIN` tương ứng trong `backend/.env`).
- Để trỏ proxy `/api` sang cổng backend khác khi test: đặt biến môi trường `LMS_TEST_API_TARGET=http://127.0.0.1:<port>` trước khi chạy `npm run dev`.

> **Bảo mật:** Tuyệt đối **không** đặt `AI_INTERNAL_API_KEY`, `GEMINI_API_KEY`, hay `QDRANT_URL` vào `frontend/.env`.

---

## 3. Các phân hệ & Đường dẫn chính

- **Xác thực:** `/login`, `/forgot-password`, `/change-password` (tự động điều hướng theo vai trò tài khoản).
- **Student Portal (`/student/*`):**
  - Bảng điều khiển (`/student/dashboard`), khóa học (`/student/courses`)
  - Chi tiết khóa học: Nội dung, Bài tập, Quiz, Thông báo, Tài liệu, và **AI Assistant** (`/student/courses/:courseId/assistant`) hiển thị câu trả lời có căn cứ kèm trích dẫn nguồn (`Page`, `Slide`, `Block`)
  - Tin nhắn (`/student/messages`), tìm kiếm (`/student/search`)
- **Instructor Portal (`/instructor/*`):**
  - Bảng điều khiển, quản lý khóa học, tải lên/xóa tài liệu (PDF/DOCX/PPTX tự động đồng bộ sang AI Service), quản lý bài tập & chấm bài, tạo/chấm Quiz, danh sách sinh viên, thông báo, nhắn tin
- **Admin Portal (`/admin/*`):**
  - Bảng điều khiển, thống kê, quản lý người dùng (`/admin/users`), khóa học (`/admin/courses`), ghi danh (`/admin/enrollments`), và duyệt yêu cầu đặt lại mật khẩu (`/admin/password-resets`)

---

## 4. Các lệnh npm thường dùng

| Lệnh | Mục đích |
|---|---|
| `npm run dev` | Chạy Vite dev server tại `http://localhost:5173` |
| `npm run build` | Build bản production vào thư mục `dist/` |
| `npm run preview` | Xem thử bản build production |
| `npm run lint` | Kiểm tra cú pháp bằng ESLint |
| `npm test` | Chạy unit/component tests bằng Vitest (gồm `courseAssistant.test.jsx`) |
| `npm run test:auth` | Chạy unit tests cho module xác thực |
| `npm run test:e2e` | Chạy kiểm thử trình duyệt bằng Playwright |
| `npm run test:e2e:auth` | Chạy E2E Playwright riêng cho luồng xác thực |
