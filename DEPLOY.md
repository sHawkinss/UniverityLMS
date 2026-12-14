# Hướng dẫn Deploy University-LMS Miễn Phí 100% (Render + Atlas + Qdrant Cloud + Gemini)

Tài liệu này hướng dẫn triển khai toàn bộ hệ thống **University-LMS (MERN Stack + FastAPI Hybrid RAG + Qdrant + Gemini)** **hoàn toàn miễn phí, không cần thẻ tín dụng** và chạy trọn vẹn **2 service trên Render Free** thông qua chế độ `EMBEDDING_PROVIDER=gemini` (chỉ tốn ~100 MB RAM cho `ai-service`).

---

## 1. Kiến trúc triển khai miễn phí

| Thành phần | Dịch vụ miễn phí | Gói Free Tier | Vai trò |
|---|---|---|---|
| **Web (`frontend/` + `backend/`)** | **Render** (`university-lms`) | Web Service Free (512 MB RAM, ngủ sau 15 phút không truy cập) | Express phục vụ API `/api/*` và static `frontend/dist` trên **cùng một domain HTTPS** (giữ nguyên cookie `HttpOnly`). |
| **AI Service (`ai-service/`)** | **Render** (`university-lms-ai`) | Web Service Free (512 MB RAM, ngủ sau 15 phút không truy cập) | Chạy FastAPI với `EMBEDDING_PROVIDER=gemini` (`gemini-embedding-001`, 1024 chiều) + Lexical Sparse Hashing + RRF (`RAG_RETRIEVAL_STRATEGY=hybrid`) và Gemini generation. |
| **Database** | **MongoDB Atlas** | M0 Free Forever (512 MB, hỗ trợ Replica Set) | Lưu người dùng, khóa học, bài tập, quiz, phiên đăng nhập và hỗ trợ transaction. |
| **Vector Database** | **Qdrant Cloud** | Free Forever (1 GB RAM / 4 GB đĩa) | Lưu vector Dense + Sparse bền vững trên cloud qua HTTPS + API Key. |
| **LLM & Cloud Embeddings** | **Google Gemini API** | Free Tier (Google AI Studio) | Tạo vector embedding 1024 chiều, sinh câu trả lời RAG có trích dẫn và tạo Quiz AI. |

---

## 2. Chuẩn bị Git & Tạo khóa nội bộ dùng chung

1. Tạo một chuỗi bí mật dùng chung (`AI_INTERNAL_API_KEY`) bằng PowerShell tại `D:\New folder\UniversityLMS`:
   ```powershell
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```
   Lưu chuỗi này lại để điền cho cả 2 service trên Render.
2. Hoàn tất Git và push lên GitHub (lưu ý file `README.md` nếu đang ở trạng thái `AA README.md` unmerged thì chạy `git add README.md` trước):
   ```powershell
   git add README.md
   git add .
   git status
   git commit -m "Prepare 100% free Render deployment with Gemini cloud embeddings"
   git push origin main
   ```

---

## 3. Bước 1 — MongoDB Atlas (M0 Free) & Nạp dữ liệu mẫu

1. Đăng nhập [MongoDB Atlas](https://www.mongodb.com/cloud/atlas), tạo Cluster **M0 Free** (gợi ý region Singapore).
2. Trong **Database Access**: tạo user (ví dụ `lms_admin`, password chữ + số).
3. Trong **Network Access → IP Access List**: thêm `0.0.0.0/0` và **tắt nút gạt temporary 6 hours** để mở truy cập vĩnh viễn cho Render.
4. Vào **Database → Connect → Drivers → Node.js** để lấy chuỗi `MONGO_URI`.
5. Chạy từ máy local trong `backend/` để nạp dữ liệu mẫu (gồm 12 PDF demo) và xếp hàng AI index:
   ```powershell
   cd backend
   $env:MONGO_URI="mongodb+srv://<username>:<password>@<cluster>.mongodb.net/?retryWrites=true&w=majority"
   $env:MONGO_DB_NAME="UniversityLMS"
   npm run seed
   npm run ai:queue-materials
   ```

---

## 4. Bước 2 — Tạo Qdrant Cloud (Free Forever)

1. Đăng ký/đăng nhập [Qdrant Cloud](https://cloud.qdrant.io/).
2. Tạo Cluster gói **Free** (1 GB RAM).
3. Lưu lại:
   - **Cluster URL** (`QDRANT_URL`, ví dụ `https://xxxx-xxxx.cloud.qdrant.io:6333`).
   - **API Key** (`QDRANT_API_KEY`).

---

## 5. Bước 3 — Lấy Google Gemini API Key (Free Tier)

1. Truy cập [Google AI Studio](https://aistudio.google.com/apikey).
2. Tạo API Key miễn phí (`GEMINI_API_KEY`).

---

## 6. Bước 4 — Deploy cả 2 Service lên Render Free

1. Đăng nhập [Render](https://render.com/) bằng tài khoản **GitHub**.
2. Chọn **New + → Blueprint** và chọn repository **`UniverityLMS`** (Render tự đọc file [`render.yaml`](render.yaml) gồm `university-lms-ai` và `university-lms`).
3. Điền các biến môi trường Render yêu cầu:
   - Cho **`university-lms-ai`**:
     - `AI_INTERNAL_API_KEY`: chuỗi bí mật đã tạo ở mục Chuẩn bị.
     - `QDRANT_URL`: Cluster URL từ Bước 2.
     - `QDRANT_API_KEY`: API Key từ Bước 2.
     - `GEMINI_API_KEY`: API Key từ Bước 3.
   - Cho **`university-lms`**:
     - `MONGO_URI`: chuỗi kết nối MongoDB Atlas từ Bước 1.
     - `AI_INTERNAL_API_KEY`: **giống hệt** `AI_INTERNAL_API_KEY` của `university-lms-ai`.
4. Nhấn **Apply** và chờ cả 2 service build xong và chuyển **Live**.
5. **Nối Web Backend với AI Service (1 thao tác duy nhất):**
   - Mở service **`university-lms-ai`** trên Render Dashboard → copy URL công khai của nó (dạng `https://university-lms-ai-xxxx.onrender.com`, **không có dấu `/` ở cuối**).
   - Mở service **`university-lms`** → tab **Environment** → sửa biến **`AI_SERVICE_URL`** thành URL vừa copy → nhấn **Save Changes** để Web Backend restart lại.

---

## 7. Bước 5 — Kiểm tra hệ thống sau khi Deploy

1. Kiểm tra AI Service: mở `https://university-lms-ai-xxxx.onrender.com/health` → `{"status":"ok","service":"university-lms-ai"}`.
2. Kiểm tra Web Backend & DB: mở `https://university-lms-xxxx.onrender.com/api/health` → `"backend": "connected"`, `"database": "connected"`.
3. Chờ khoảng 1–2 phút sau khi nối `AI_SERVICE_URL`: `aiSyncWorker` sẽ tự động khôi phục 12 PDF mẫu và gọi `university-lms-ai` để lập chỉ mục vào **Qdrant Cloud**.
4. Mở `https://university-lms-xxxx.onrender.com`, đăng nhập thử bằng tài khoản mẫu (`admin01@gmail.com`, `instructor01@gmail.com`, `student01@gmail.com`), kiểm tra **Student → AI Assistant** và **Instructor → AI Quiz Generator**.

---

## 8. Lưu ý quan trọng về Free Tier & Trình bày CV

- **Giới hạn 750 giờ miễn phí/tháng của Render:** Tổng thời gian chạy của mọi service trong một tài khoản Render Free cộng lại dùng chung hạn mức **750 giờ/tháng**. Vì Blueprint chạy **2 service**, **không nên** dùng UptimeRobot/Cron-job để ping giữ thức cả 2 service 24/7 cùng lúc (sẽ chạm mốc 750 giờ sau nửa tháng). Để tự nhiên ngủ khi không có người truy cập (hoặc chỉ ping nhẹ vào giờ hành chính khi đang rải CV), bạn sẽ hoàn toàn miễn phí cả tháng.
- **Ghi chú trên CV:** Thêm 1 dòng nhỏ bên cạnh link demo: *"Deployed on Render Free (cold start ~30–50s on first request)"* và nêu bật kiến trúc **MERN Single-Origin + FastAPI Hybrid RAG + Qdrant Cloud + Gemini**.
