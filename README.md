# ChatDoc

[![GitHub stars](https://img.shields.io/github/stars/0xarchit/chatdoc?style=social)](https://github.com/0xarchit/chatdoc/stargazers)
![GitHub issues](https://img.shields.io/github/issues/0xarchit/chatdoc)
[![Repo Size](https://img.shields.io/github/repo-size/0xarchit/ChatDoc?style=flat-square)](https://github.com/0xarchit/ChatDoc)

> An explainable, hybrid-retrieval (BM25 sparse + dense vectors) RAG document assistant powered by FastAPI, React, Vite, Milvus, and OpenAI-compatible LLMs/embeddings (e.g. cloud BGE-M3).

## Preview
![ChatDoc landing page](assets/Landing.png)

![ChatDoc workspace](assets/Dashboard.png)

[Upload progress](assets/Upload%20Progress.png) · [Streaming answer](assets/Streaming%20Answer.png) · [Cited answer](assets/Cited%20Answer.png) · [Mobile workspace](assets/Mobile%20Workspace.png)

## Architecture
```mermaid
flowchart TB
  subgraph Frontend
    UI[React & Vite UI] -->|HTTP and SSE| API[FastAPI]
  end
  subgraph Backend
    API --> Extract[Text Extraction + Page Metadata]
    Extract --> Chunk[Token-budgeted Chunking]
    Chunk --> Embed[OpenAI-compatible Embeddings e.g. BGE-M3]
    Embed --> Store[(Milvus v2: dense vector + BM25 sparse)]
    API --> Retrieve[Hybrid Retrieval]
    Retrieve --> Dense[Dense ANN search]
    Retrieve --> Sparse[BM25 full-text search]
    Dense --> Fuse[RRF / Weighted Fusion]
    Sparse --> Fuse
    Fuse --> LLM[OpenAI-compatible LLM]
    Fuse --> Trace[Explainability Trace]
    LLM --> Answer[Grounded Answer + Citations]
  end
```

## Features
- **Folders & multi-document chats**: bundle up to 3 documents (20 MB combined) into a folder and run as many independent chat threads as you need over that folder
- Upload PDF, PNG, JPEG, TXT, CSV, XLSX, PPTX, and DOCX with page, slide, or sheet numbers preserved
- **Live progress** for extraction, OCR, chunking, embedding, indexing, and retrieval. The chat displays answer text as the provider streams it and adds citations with the final response.
- **English OCR** for PNG, JPEG, and PDFs with scanned pages. OCR attempts are capped at 20 scanned pages per file. Embedded text remains eligible for indexing throughout the PDF. Standalone images may be up to 16 megapixels.
- Token-budgeted chunking with overlap (`CHUNK_SIZE_TOKENS`, `CHUNK_OVERLAP_TOKENS`)
- **Hybrid retrieval**: dense vectors (OpenAI-compatible embeddings as configured in `.env`) + native Milvus BM25 sparse search, fused with RRF or weighted ranking
- **Explainability**: every `/query` response includes citations and a retrieval trace — per-chunk dense score/rank, BM25 score/rank, fused score/rank, matched query terms, selected-for-prompt flag, per-stage timings, and retrieval parameters
- **Workspace** with a folder library, multi-file uploads, cited answers, and a “Why this answer?” panel with passages, retrieval scores, timings, and raw JSON
- Retrieval mode switch in the UI: hybrid / dense-only / sparse-only (to compare)
- Configurable OpenAI-compatible LLM and embedding endpoints: base URL, API key, model ID all from `.env` (nothing hardcoded)
- Optional per-request BYOK overrides (embeddings, LLM, vector store)
- Docker images for backend and frontend published to GHCR on version tags

## Tech Stack
- **Backend**: FastAPI, Python, pymilvus (Milvus 2.5+ / Zilliz Cloud), httpx, PDFium, Pillow, Tesseract, python-pptx, python-docx, Pandas
- **Frontend**: React, Vite, TypeScript, Tailwind CSS, shadcn/ui
- **Retrieval**: Milvus v2 schema with native `FunctionType.BM25` sparse field + dense `FLOAT_VECTOR` (AUTOINDEX/COSINE)
- **LLM & Embeddings**: any OpenAI-compatible `/chat/completions` and `/embeddings` endpoint

## Getting Started

### Prerequisites
- Python >= 3.11
- Node.js >= 18 and npm
- Milvus 2.5+ cluster or Zilliz Cloud (native BM25 requires 2.5+)
- OpenAI-compatible chat + embeddings provider (base URL, API key, model IDs)
- Tesseract with English data for local OCR. Install it on `PATH` or set `TESSERACT_CMD` to the executable path. The backend Docker image includes it.

### Backend Setup
```powershell
cd Backend
copy .env.example .env
# Edit .env and set:
#   LLM_BASE_URL, LLM_API_KEY, LLM_MODEL
#   EMBEDDING_BASE_URL, EMBEDDING_API_KEY, EMBEDDING_MODEL   (e.g. cloud BGE-M3)
#   ZILLIZ_URI, ZILLIZ_TOKEN, COLLECTION_NAME
#   optional tuning: retrieval, chunking, CORS_ORIGINS, ADMIN_TOKEN
pip install -r requirements.txt
uvicorn main:app --reload
```

### Frontend Setup
```powershell
cd Frontend
copy .env.example .env
# Set VITE_API_BASE_URL to your backend origin (e.g. http://localhost:8000)
npm install
npm run dev
```

### Tests
```powershell
cd Backend
python -m unittest discover -s tests -v
```

### Docker
```powershell
docker build -t chatdoc-backend ./Backend
docker build --build-arg VITE_API_BASE_URL=http://localhost:8000 -t chatdoc-frontend ./Frontend
```

Prebuilt images are published by `.github/workflows/docker-publish.yml` on version tag pushes (`v*`):
- `ghcr.io/0xarchit/chatdoc-backend`
- `ghcr.io/0xarchit/chatdoc-frontend`

For Render, use a Docker web service rooted at `Backend`. The image binds to Render’s `PORT` and uses a single Uvicorn process. Document uploads run one at a time, with one bounded grayscale raster per OCR attempt and embeddings indexed in batches of at most 64. Configure `CORS_ORIGINS` for the frontend URL and keep Milvus, embeddings, and chat generation on their configured external services.

## API Reference

### `POST /upload`
- **Content-Type**: `multipart/form-data`
- **Fields**: `file` (required), optional BYOK overrides (`embedding_base_url`, `embedding_api_key`, `embedding_model`, `llm_*`, `zilliz_uri`, `zilliz_token`, `collection_name`)
- **200**: `{ upload_id, filename, pages, chunks, embedding_model, embedding_dim, collection_name, ocr_pages, ocr_skipped_pages, ocr_unreadable_pages, ocr_unavailable }`. Page counts refer to indexed text-bearing pages and recovered OCR pages. Citation page numbers refer to the original document.
- **400** unsupported/empty text, **413** too large, **503** missing config, **502** provider error

### `POST /query`
- **Body**:
  ```json
  {
    "question": "string",
    "upload_ids": ["upload-id-1", "upload-id-2"],
    "history": [{ "role": "user|assistant", "content": "string" }],
    "retrieval": { "mode": "hybrid|dense|sparse", "fusion": "rrf|weighted", "top_k": 6, "dense_k": 20, "sparse_k": 20 },
    "explain": true
  }
  ```
- **200**: `{ answer, citations: [{index, chunk_id, source, page, quote}], retrieval: {mode, fusion, rrf_k, params, candidates: [{chunk_id, source, page, text, dense_score, dense_rank, sparse_score, sparse_rank, fused_score, fused_rank, matched_terms, selected_for_prompt, citation_index}]}, timings_ms, question_used, trace_id, usage }`
- `upload_ids` accepts 1..`MAX_FILES_PER_CHAT` (default 3) document ids; retrieval runs across all of them and citations identify the source file + page.

### Server-sent events

Send `Accept: text/event-stream` to either POST endpoint to receive SSE. Each `status` event contains a `stage` and any available counters such as `completed` and `total`. Chat emits `delta` events with a `text` field as the model generates output. A `result` event carries the same payload as the JSON response. Once streaming begins, processing failures arrive as an `error` event with a `detail` field. Requests without this `Accept` header return JSON as usual.

### `DELETE /documents/{upload_id}`
- **Body** (optional): `{ zilliz_uri, zilliz_token, collection_name }`
- **200**: `{ status: "deleted", upload_id }`

### `POST /admin/delete-all`
- **Header**: `X-Admin-Token: <ADMIN_TOKEN>`
- **200**: `{ status: "all_deleted" }`

### Other
- `GET /active`, `GET /health` — liveness
- `GET /config` — non-secret runtime config (models, collection, retrieval defaults)
- `GET /trace/{trace_id}` — last retrieved traces (bounded in-memory store)

## License
This project is licensed under the MIT License. See [LICENSE](LICENSE) for details.
