# University-LMS — AI Service (Document Ingestion, Basic & Advanced RAG)

Microservice Python FastAPI đảm nhận toàn bộ pipeline AI cho **University-LMS**:
- Trích xuất văn bản (`PDF`, `DOCX`, `PPTX`) và phân đoạn theo token (`256` tokens, overlap `48`).
- Tạo vector kép **Dense (1024 chiều)** + **Sparse (Lexical Weights)** bằng mô hình `BAAI/bge-m3`.
- Lưu trữ và quản lý phiên bản vector trong **Qdrant** (`lms_course_chunks_v1`) với phân quyền nghiêm ngặt theo `course_id`, `material_id`, và `index_version`.
- Hỗ trợ 3 chiến lược truy xuất cấu hình phía server:
  1. **`dense` (Basic RAG — mặc định):** Truy xuất vector dense.
  2. **`hybrid` (Hybrid RAG):** Truy xuất Dense + Sparse kết hợp **Reciprocal Rank Fusion (RRF)**.
  3. **`advanced` (Advanced RAG):** Dense + Sparse + RRF + **Cross-Encoder Reranking** (`BAAI/bge-reranker-v2-m3`).
- Sinh câu trả lời có cấu trúc và kiểm chứng trích dẫn nghiêm ngặt bằng **Google Gemini** (`google-genai` + Pydantic).

---

## 1. Yêu cầu môi trường

- **Python**: `3.11` – `3.13` (đã kiểm thử trên `3.13.15`)
- **Docker Desktop** (để chạy Qdrant `v1.19.1`)
- **Google Gemini API Key** ([Google AI Studio](https://aistudio.google.com/apikey))
- **Dung lượng đĩa & RAM**:
  - Tối thiểu ~5–6 GB trống cho `dense`/`hybrid` (`BAAI/bge-m3` ~2.2 GB).
  - Thêm ~2.3 GB đĩa và ~4.5–5.5 GB RAM nếu bật `RAG_RETRIEVAL_STRATEGY=advanced` (`BAAI/bge-reranker-v2-m3`).

---

## 2. Hướng dẫn cài đặt và khởi chạy

### Bước 1: Khởi chạy Qdrant Vector Database

```powershell
cd ai-service
docker compose -f compose.qdrant.yml up -d
```

Kiểm tra Qdrant tại cổng `6333`:

```powershell
curl http://127.0.0.1:6333/collections
```

### Bước 2: Tạo Virtual Environment và cài thư viện

**Windows (PowerShell):**

```powershell
cd ai-service
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
pip install -r requirements.txt
```

> Nếu PowerShell báo chặn script (`ExecutionPolicy`), chạy trước:
> `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`

**macOS / Linux:**

```bash
cd ai-service
python3 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
pip install -r requirements.txt
```

### Bước 3: Cấu hình biến môi trường (`ai-service/.env`)

Tạo file `.env` từ mẫu:

```powershell
Copy-Item .env.example .env   # macOS/Linux: cp .env.example .env
```

Điền cấu hình thực tế vào `ai-service/.env`:

```env
# Bắt buộc — phải trùng khớp với AI_INTERNAL_API_KEY trong backend/.env
AI_INTERNAL_API_KEY=your_shared_internal_api_key

# Địa chỉ Qdrant (mặc định: http://127.0.0.1:6333)
QDRANT_URL=http://127.0.0.1:6333

# Bắt buộc để sinh câu trả lời bằng Gemini
GEMINI_API_KEY=your_gemini_api_key

# Tùy chọn model Gemini (mặc định: gemini-3.5-flash-lite)
# GEMINI_MODEL=gemini-3.5-flash-lite

# ==============================================================
# Phase 4 — Cấu hình chiến lược truy xuất & Advanced RAG
# ==============================================================
# Chiến lược: dense (mặc định) | hybrid | advanced
RAG_RETRIEVAL_STRATEGY=dense

# Cấu hình Hybrid Search & RRF
# RAG_DENSE_CANDIDATES=20
# RAG_SPARSE_CANDIDATES=20
# RAG_RRF_K=60
# RAG_RERANK_CANDIDATES=20

# Cấu hình Cross-Encoder Reranker (chỉ tải khi strategy=advanced)
# RAG_RERANKER_MODEL=BAAI/bge-reranker-v2-m3
# RAG_RERANKER_BATCH_SIZE=8
# RAG_RERANKER_MAX_LENGTH=512
# RAG_RERANKER_NORMALIZE=false
```

### Bước 4: Khởi chạy FastAPI Server

`app/main.py` tự động nạp file `ai-service/.env` khi khởi chạy bằng `uvicorn` (không cần gõ thủ công `$env:RAG_RETRIEVAL_STRATEGY=...` hay `--env-file .env`; nếu có đặt biến môi trường trên shell thì shell vẫn được ưu tiên ghi đè):

**Windows (PowerShell):**

```powershell
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8001
```

**macOS / Linux:**

```bash
./.venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port 8001
```

Kiểm tra dịch vụ hoạt động:

```powershell
curl http://127.0.0.1:8001/health
# Kết quả: {"status":"ok","service":"university-lms-ai"}
```

---

## 3. Chuyển đổi chiến lược RAG (`dense` / `hybrid` / `advanced`)

| Biến môi trường | Mặc định | Miền hợp lệ | Mô tả |
|---|---|---|---|
| `RAG_RETRIEVAL_STRATEGY` | `dense` | `dense`, `hybrid`, `advanced` | Chọn Basic RAG, Hybrid RRF, hoặc Advanced RAG + Cross-Encoder |
| `RAG_DENSE_CANDIDATES` | `20` | `1..100` | Số ứng viên lấy từ dense search |
| `RAG_SPARSE_CANDIDATES` | `20` | `1..100` | Số ứng viên lấy từ sparse search |
| `RAG_RRF_K` | `60` | `>= 1` | Hằng số $k$ trong công thức RRF: $\sum 1/(k + \text{rank})$ |
| `RAG_RERANK_CANDIDATES` | `20` | `1..100` | Số ứng viên sau RRF đưa vào Cross-Encoder |
| `RAG_RERANKER_MODEL` | `BAAI/bge-reranker-v2-m3` | Chuỗi không rỗng | Model HuggingFace Cross-Encoder |
| `RAG_RERANKER_BATCH_SIZE` | `8` | `1..128` | Kích thước mini-batch khi rerank trên CPU |
| `RAG_RERANKER_MAX_LENGTH` | `512` | `64..1024` | Độ dài token tối đa cho cặp `(query, chunk)` |
| `RAG_RERANKER_NORMALIZE` | `false` | `true`/`false` | Áp dụng hàm sigmoid chuẩn hóa điểm logit về `(0, 1)` |

> Nếu đặt giá trị cấu hình không hợp lệ, API `/internal/rag/ask` sẽ trả `503` thay vì tự âm thầm lùi về `dense`. Tương tự, nếu Cross-Encoder lỗi trong chế độ `advanced`, API trả `502` thay vì báo thành công giả.

---

## 4. API nội bộ chính

Tất cả route `/internal/*` bắt buộc gửi header `X-Internal-API-Key`:

- `GET /health` — Kiểm tra trạng thái dịch vụ (không cần API key).
- `POST /internal/ingestion` — Tải lên file `.pdf`/`.docx`/`.pptx` (`multipart/form-data`: `file`, `course_id`, `material_id`, `index_version`).
- `GET /internal/materials/{course_id}/{material_id}/versions/{index_version}` — Kiểm tra số chunk đã lưu trong Qdrant.
- `DELETE /internal/materials/{course_id}/{material_id}/versions/{index_version}` — Xóa một phiên bản tài liệu.
- `DELETE /internal/materials/{course_id}/{material_id}` — Xóa toàn bộ vector của tài liệu.
- `POST /internal/rag/ask` — Hỏi đáp có căn cứ theo `course_id` và danh sách `active_versions` được backend ủy quyền.

---

## 5. Kiểm thử & Đánh giá so sánh RAG

Chạy từ thư mục `ai-service/` (luôn dùng `python -m pytest` để Python nạp đúng package `app`):

```powershell
# 1. Unit & Security tests (không cần Qdrant / Gemini)
.\.venv\Scripts\python.exe -m pytest -q --ignore=tests/test_document_parser.py

# 2. Live integration tests (cần Qdrant đang chạy với dữ liệu PecinovskyOOP.pdf)
$env:RUN_ADVANCED_RAG_LIVE_TESTS = "1"
.\.venv\Scripts\python.exe -m pytest -v tests/test_advanced_rag_integration.py

# 3. Đánh giá so sánh 3 chiến lược (dense vs hybrid vs advanced)
# Chế độ retrieval-only (không cần GEMINI_API_KEY):
.\.venv\Scripts\python.exe -m evaluation.evaluate_advanced_rag --mode retrieval

# Chế độ full end-to-end (cần GEMINI_API_KEY trong môi trường):
.\.venv\Scripts\python.exe -m evaluation.evaluate_advanced_rag --mode full

# 4. Chạy thử thủ công 1 câu hỏi từ CLI (cần GEMINI_API_KEY):
.\.venv\Scripts\python.exe -m tests.manual_advanced_rag --strategy advanced --question "What is encapsulation?" --send-context
```

Kết quả đánh giá được lưu riêng trong `tests/results/advanced_rag_comparison_*.json` và không ghi đè baseline Phase 3 (`tests/results/basic_rag_*.json`).

---

## 6. Lưu ý vận hành & Xử lý lỗi thường gặp

- **Tải model lần đầu:** Lần gọi đầu tiên sẽ tải `BAAI/bge-m3` (~2.2 GB) và `BAAI/bge-reranker-v2-m3` (~2.3 GB nếu bật `advanced`). Các lần sau tải từ HuggingFace cache cục bộ.
- **Hiệu năng CPU ở chế độ `advanced`:** Rerank 20 ứng viên trên CPU mất khoảng `12–17s` mỗi câu hỏi (vẫn nằm trong timeout `90s` của Backend). Để giảm độ trễ trên CPU, có thể hạ `RAG_RERANK_CANDIDATES=10` hoặc dùng `RAG_RETRIEVAL_STRATEGY=hybrid` (~0.26s truy xuất).
- **Lỗi `503 Service Unavailable`:** Do chưa nạp `AI_INTERNAL_API_KEY` (quên `--env-file .env`), cấu hình `RAG_*` không hợp lệ, thiếu `GEMINI_API_KEY`, hoặc dịch vụ đang xử lý một yêu cầu RAG/ingestion khác (`Retry-After: 5`).
- **Lỗi `401 Unauthorized`:** `AI_INTERNAL_API_KEY` không khớp với `backend/.env`.
- **Bảo toàn dữ liệu Qdrant:** Không xóa volume `qdrant_storage` hoặc tái tạo collection `lms_course_chunks_v1` nếu đang giữ dữ liệu thực nghiệm `PecinovskyOOP.pdf` (`1,579` chunks).
