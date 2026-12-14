# Hướng dẫn Deploy University-LMS Miễn Phí 100% (Gắn CV)

Tài liệu này hướng dẫn triển khai toàn bộ hệ thống **University-LMS (MERN Stack + FastAPI Hybrid/Advanced RAG + BGE-M3 + Qdrant + Gemini)** hoàn toàn miễn phí và không yêu cầu thẻ tín dụng.

---

## 1. Kiến trúc triển khai miễn phí

| Thành phần | Dịch vụ miễn phí | Gói Free Tier | Vai trò |
|---|---|---|---|
| **Frontend + Backend** (`frontend/` + `backend/`) | **Render** | Web Service Free (512 MB RAM, ngủ sau 15 phút không truy cập) | Express phục vụ API `/api/*` và static `frontend/dist` trên **cùng một domain HTTPS** (giữ nguyên cookie `HttpOnly`, không lỗi CORS/proxy). |
| **AI Service** (`ai-service/`) | **Hugging Face Spaces** | Docker SDK — CPU Basic Free (**16 GB RAM**, 2 vCPU, 50 GB đĩa, ngủ sau 48h không truy cập) | Chạy FastAPI + `BAAI/bge-m3` (~2.2 GB) phục vụ Ingestion, Hybrid RAG và AI Quiz Generator. |
| **Database** | **MongoDB Atlas** | M0 Free Forever (512 MB, hỗ trợ Replica Set) | Lưu người dùng, khóa học, bài tập, quiz, phiên đăng nhập và hỗ trợ transaction. |
| **Vector Database** | **Qdrant Cloud** | Free Forever (1 GB RAM / 4 GB đĩa) | Lưu vector Dense + Sparse bền vững trên cloud qua HTTPS + API Key. |
| **LLM** | **Google Gemini API** | Free Tier (Google AI Studio) | Sinh câu trả lời RAG có trích dẫn và tạo câu hỏi Quiz tự động. |

---

## 2. Chuẩn bị trước khi deploy (Git)

Kiểm tra trạng thái Git hiện tại trước khi push lên GitHub:
- Nếu file `README.md` đang ở trạng thái conflict/unmerged (`AA README.md`), hãy kiểm tra lại nội dung và đánh dấu đã xử lý trước khi commit:
  ```powershell
  git add README.md
  git status
  ```
- Đảm bảo không commit các file `.env` cục bộ (`backend/.env`, `ai-service/.env`).

---

## 3. Bước 1 — Tạo MongoDB Atlas (M0 Free) & Nạp dữ liệu mẫu

1. Đăng ký/đăng nhập [MongoDB Atlas](https://www.mongodb.com/cloud/atlas).
2. Tạo Cluster mới chọn gói **M0 Free**.
3. Trong **Database Access**: tạo user (ví dụ `lms_admin`) với quyền `Read and write to any database` và lưu lại mật khẩu.
4. Trong **Network Access**: thêm IP `0.0.0.0/0` (*Allow Access from Anywhere*) để Render Free (IP động) kết nối được.
5. Vào **Connect → Drivers** để lấy chuỗi `MONGO_URI` dạng:
   ```text
   mongodb+srv://<username>:<password>@<cluster>.mongodb.net/?retryWrites=true&w=majority
   ```
6. Từ máy local, chạy nạp dữ liệu mẫu (gồm tài khoản demo và 12 tài liệu PDF mẫu) lên Atlas và xếp hàng chờ AI index:
   ```powershell
   cd backend
   $env:MONGO_URI="mongodb+srv://<username>:<password>@<cluster>.mongodb.net/?retryWrites=true&w=majority"
   $env:MONGO_DB_NAME="UniversityLMS"
   npm run seed
   npm run ai:queue-materials
   ```
   > **Lưu ý:** Không để sót biến `$env:MONGO_URI` khi test local sau này (nếu chỉ chạy trong phiên PowerShell mới sẽ không ảnh hưởng).

---

## 4. Bước 2 — Tạo Qdrant Cloud (Free Forever)

1. Đăng ký/đăng nhập [Qdrant Cloud](https://cloud.qdrant.io/).
2. Tạo Cluster chọn gói **Free** (1 GB RAM, không cần thẻ).
3. Lưu lại:
   - **Cluster URL** (`QDRANT_URL`, ví dụ `https://xxxx-xxxx.aws.cloud.qdrant.io:6333` hoặc URL HTTPS mặc định của cluster).
   - **API Key** (`QDRANT_API_KEY`).

---

## 5. Bước 3 — Lấy Google Gemini API Key (Free Tier)

1. Truy cập [Google AI Studio](https://aistudio.google.com/apikey).
2. Tạo một API Key miễn phí và lưu lại giá trị `GEMINI_API_KEY`.

---

## 6. Bước 4 — Deploy `ai-service` lên Hugging Face Spaces (16 GB RAM Free)

Hugging Face Spaces hỗ trợ chạy Docker container miễn phí với **16 GB RAM** — đủ chạy model `BAAI/bge-m3` mà các PaaS free 512 MB khác không chạy được.

1. Tạo tài khoản tại [Hugging Face](https://huggingface.co/).
2. Chọn **New Space**:
   - **Space name:** ví dụ `university-lms-ai`
   - **License:** `mit` (hoặc tùy chọn)
   - **Select the Space SDK:** chọn **Docker** → mẫu **Blank**
   - **Space hardware:** chọn **CPU basic (2 vCPU · 16 GB RAM · Free)**
   - **Visibility:** `Public` (hoặc `Private` — nếu chọn Public, mọi endpoint `/internal/*` vẫn được bảo vệ bằng header `X-Internal-API-Key`).
3. Vào tab **Settings → Variables and secrets** của Space, thêm các **Secrets** sau:
   - `AI_INTERNAL_API_KEY`: tự tạo 1 chuỗi bí mật ngẫu nhiên dài (ví dụ 32+ ký tự), **lưu lại để điền giống hệt vào Render**.
   - `QDRANT_URL`: URL từ Bước 2.
   - `QDRANT_API_KEY`: API Key từ Bước 2.
   - `GEMINI_API_KEY`: API Key từ Bước 3.
   - `RAG_RETRIEVAL_STRATEGY`: `hybrid` *(khuyến nghị: dùng Dense + Sparse + RRF, tốc độ nhanh trên CPU ~1–2s; không khuyến nghị `advanced` trên CPU Free vì Cross-Encoder reranker mất ~12s/lần hỏi)*.
4. Đẩy thư mục `ai-service/` lên repo Git của Space (trong một thư mục tạm riêng để không ảnh hưởng repo chính):
   ```powershell
   # Tạo thư mục tạm và clone Space của bạn
   git clone https://huggingface.co/spaces/<hf-username>/university-lms-ai "$env:TEMP\hf-ai-space"
   Copy-Item -Path ".\ai-service\app" -Destination "$env:TEMP\hf-ai-space\app" -Recurse -Force
   Copy-Item -Path ".\ai-service\Dockerfile", ".\ai-service\.dockerignore", ".\ai-service\requirements.txt" -Destination "$env:TEMP\hf-ai-space\" -Force
   ```
   Mở `"$env:TEMP\hf-ai-space\README.md"` và đảm bảo phần đầu file có YAML frontmatter của Hugging Face Docker Space:
   ```yaml
   ---
   title: University LMS AI Service
   sdk: docker
   app_port: 7860
   ---
   ```
   Sau đó commit và push lên Hugging Face Space (dùng Hugging Face Access Token khi Git hỏi mật khẩu):
   ```powershell
   cd "$env:TEMP\hf-ai-space"
   git add .
   git commit -m "Deploy University LMS AI Service"
   git push
   ```
5. Chờ Space build xong (lần đầu mất khoảng 5–10 phút để build image và cài thư viện). Kiểm tra endpoint:
   ```text
   https://<hf-username>-university-lms-ai.hf.space/health
   ```
   Kết quả mong đợi: `{"status":"ok","service":"university-lms-ai"}`.

---

## 7. Bước 5 — Deploy Frontend + Backend lên Render Free

1. Push toàn bộ repo `UniversityLMS` (đã có `render.yaml` và các file cập nhật) lên GitHub.
2. Đăng nhập [Render](https://render.com/) bằng GitHub.
3. Chọn **New + → Blueprint** và chọn repository `UniverityLMS` của bạn (Render sẽ tự đọc file [`render.yaml`](render.yaml)).
4. Điền các biến môi trường còn thiếu khi Render hỏi:
   - `MONGO_URI`: chuỗi kết nối MongoDB Atlas từ Bước 1.
   - `AI_SERVICE_URL`: URL Space của bạn, ví dụ `https://<hf-username>-university-lms-ai.hf.space` (không có dấu `/` ở cuối).
   - `AI_INTERNAL_API_KEY`: **phải giống hệt** `AI_INTERNAL_API_KEY` đã đặt trên Hugging Face Space.
5. Nhấn **Apply** để Render build `frontend/dist` và khởi động Backend.
   - Sau khi deploy xong, kiểm tra `https://<ten-service>.onrender.com/api/health` → trả về `backend: "connected"`, `database: "connected"`.
   - Khi Backend khởi động, `ensureBundledMaterialsPresent()` sẽ tự khôi phục 12 file PDF mẫu từ `backend/seed-data/materials/` và `aiSyncWorker` sẽ tự động gửi chúng sang Hugging Face Space để lập chỉ mục vào **Qdrant Cloud**. *(Lần lập chỉ mục đầu tiên sẽ tải model `BAAI/bge-m3` về cache của Space nên có thể mất 2–4 phút).*

---

## 8. Tài khoản Demo & Lưu ý khi đưa vào CV

### Tài khoản mẫu trong dữ liệu Seed
Dữ liệu mẫu trong `backend/seed-data/UniversityLMS.users.json` gồm các email:
- **Administrator:** `admin01@gmail.com`
- **Instructor:** `instructor01@gmail.com` .. `instructor05@gmail.com`
- **Student:** `student01@gmail.com` .. `student17@gmail.com`

*(Dùng mật khẩu của bộ dữ liệu seed hiện tại của bạn, hoặc có thể đặt lại mật khẩu người dùng thông qua trang Admin sau khi đăng nhập).*

### Mẹo tối ưu trải nghiệm cho Nhà tuyển dụng (HR / Tech Lead)
1. **Giữ ấm server khi đang rải CV (tùy chọn, miễn phí):**
   - Dùng [UptimeRobot](https://uptimerobot.com/) hoặc [Cron-job.org](https://cron-job.org/) tạo lịch ping mỗi 10–14 phút vào `https://<ten-service>.onrender.com/api/health` (lưu ý gói Render Free có giới hạn 750 giờ chạy miễn phí mỗi tháng cho mỗi tài khoản — đủ cho 1 web service chạy liên tục 24/7 trong cả tháng).
   - Tạo thêm 1 monitor ping mỗi vài giờ vào `https://<hf-username>-university-lms-ai.hf.space/health` để tránh Space ngủ sau 48h.
2. **Ghi chú ngắn gọn trên CV / GitHub README:**
   - Gắn link Live Demo kèm dòng ghi chú nhỏ: *"Hosted on Render Free & Hugging Face Spaces — lần truy cập đầu tiên có thể mất ~30–50s để khởi động lại container."*
   - Trình bày rõ kiến trúc triển khai để ghi điểm kỹ thuật: **MERN Single-Origin Service (Render)** + **Microservice RAG Python/BGE-M3 (HF Spaces 16GB)** + **Qdrant Cloud** + **MongoDB Atlas**.
