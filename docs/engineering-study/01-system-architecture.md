# 01 — System Architecture (Phase 2)

> **Evidence Key:** `VERIFIED` = directly observed in source/config; `INFERRED` = reasoned from implementation; `NOT IMPLEMENTED` = confirmed absent.

---

## 1. The Big Picture (What Talks to What)

The app is intentionally built as **two local processes + one external API**:
1. **Frontend (Next.js 15, port 3000):** Renders the library sidebar, chat thread, and embedded PDF viewer.
2. **Backend (FastAPI, port 8000):** Handles file uploads, PDF text/box extraction, local ONNX embeddings/reranking, embedded Qdrant vector search, SQLite persistence, and calls Groq for text generation.
3. **Groq API (External Cloud):** The **only** thing that leaves your machine (`backend/app/services/llm.py:L28-L30`, `README.md:L19-L21`). `[VERIFIED]`

### 1.1 System Context Diagram (`VERIFIED`)

```mermaid
flowchart LR
    User(["User (Browser)"])
    FE["Next.js Frontend\nlocalhost:3000"]
    BE["FastAPI Backend\nlocalhost:8000"]
    DISK[("Local Disk\nbackend/storage/")]
    GROQ["Groq Cloud API\n(Chat Completions)"]
    HF["HuggingFace Hub\n(First-run ONNX download only)"]

    User -->|"Uploads PDFs, asks questions,\nclicks [1] citations"| FE
    FE -->|"REST + XHR Upload +\nPOST SSE Stream"| BE
    BE <-->|"Reads/writes PDFs, SQLite,\nQdrant index, ONNX cache"| DISK
    BE -->|"HTTPS Streaming Chat\n(GROQ_API_KEY)"| GROQ
    BE -.->|"Downloads ~150 MB models\non first boot only"| HF
```

---

## 2. Component Architecture (`VERIFIED`)

```mermaid
flowchart TB
    subgraph Browser["Frontend (Next.js 15 / React 19)"]
        UI["AppShell -> Sidebar / ChatPane / PdfViewer"]
        TQ["TanStack Query\n(Server cache + 1.2s doc polling)"]
        ZS["Zustand Store (useAppStore)\n(Theme, selected docs, active citation)"]
        PDFJS["react-pdf + /pdf.worker.min.mjs\n(Canvas + HighlightOverlay)"]
        API_CLIENT["lib/api.ts\n(fetch + XHR + SSE ReadableStream parser)"]

        UI --> TQ
        UI --> ZS
        UI --> PDFJS
        TQ --> API_CLIENT
    end

    subgraph Backend["Backend (FastAPI Single Process)"]
        R_DOC["routes/documents.py"]
        R_CHAT["routes/chats.py"]
        R_HEALTH["routes/health.py"]

        ING["services/ingestion.py\nThreadPoolExecutor(max_workers=1)"]
        PARSE["services/pdf_parser.py\n(pdfplumber)"]
        CHUNK["services/chunker.py\n(sentences + 0..1 rects)"]
        EMB["services/embeddings.py\n(fastembed ONNX singletons)"]
        VS["services/vector_store.py\n(QdrantClient path=...)"]
        RET["services/retriever.py\n(hybrid + rerank + overview)"]
        PRM["services/prompts.py\n(strict / open / condense / title)"]
        LLM["services/llm.py\n(Groq SDK)"]

        DB_SESS["db/session.py + models.py\n(SQLAlchemy 2.0)"]

        R_DOC --> DB_SESS
        R_DOC --> ING
        R_DOC --> VS
        ING --> PARSE --> CHUNK --> EMB --> VS
        ING --> DB_SESS

        R_CHAT --> DB_SESS
        R_CHAT --> RET
        R_CHAT --> PRM
        R_CHAT --> LLM
        RET --> EMB
        RET --> VS
        R_HEALTH --> EMB
    end

    subgraph Storage["backend/storage/ (Local Filesystem)"]
        UP["uploads/*.pdf\n(Source of truth files)"]
        SQLITE[("app.db\n(SQLite WAL: docs, chats,\nmessages, citations)")]
        QDRANT[("qdrant/\n(Derived hybrid index)")]
        MODELS["models/\n(ONNX cache)"]
    end

    API_CLIENT -->|"HTTP :8000/api/*"| R_DOC
    API_CLIENT -->|"HTTP :8000/api/*"| R_CHAT
    API_CLIENT -->|"HTTP :8000/api/health"| R_HEALTH
    PDFJS -->|"GET /api/documents/{id}/file"| R_DOC

    DB_SESS <--> SQLITE
    R_DOC <--> UP
    ING --> UP
    VS <--> QDRANT
    EMB <--> MODELS
```

---

## 3. Component Breakdown (Why, Inputs, Outputs, Dependencies, Failure)

### 3.1 Frontend Shell & State (`AppShell`, `Sidebar`, `ChatPane`, `PdfViewer`)
- **Why it exists:** Gives a 3-pane workspace (Library/Chats | Chat Thread | PDF Viewer) where clicking a citation immediately proves the answer against the original PDF (`frontend/src/components/layout/AppShell.tsx:L28-L104`). `[VERIFIED]`
- **Inputs:** User clicks, uploaded `File` objects, JSON/SSE responses from FastAPI, raw PDF bytes.
- **Outputs:** API mutations/queries, rendered Markdown with interactive `<CitationBadge>` pills, scaled highlight boxes on PDF canvases.
- **Dependencies:** `useAppStore` (`zustand`), TanStack Query (`useDocuments`, `useChats`), `useChatStream`, `react-pdf`.
- **If it fails:** If backend is unreachable, `ChatPane` shows a red banner (`backendDown`) and disables sending (`ChatPane.tsx:L114,L167-L174,L239`). No React Error Boundary exists (`NOT IMPLEMENTED`), so an uncaught render exception crashes the client tree.

### 3.2 FastAPI API Layer (`routes/documents.py`, `routes/chats.py`, `routes/health.py`)
- **Why it exists:** Exposes REST CRUD, file streaming, and SSE chat streaming while keeping `GROQ_API_KEY` server-side (`backend/app/core/config.py:L25`, `README.md:L68`). `[VERIFIED]`
- **Inputs:** Multipart PDF uploads, JSON `AskRequest` / `ChatCreate` / `ChatUpdate`.
- **Outputs:** Pydantic-validated JSON (`DocumentOut`, `ChatDetail`, etc.), `FileResponse` (`application/pdf`, `inline`), or `StreamingResponse` (`text/event-stream`).
- **Dependencies:** SQLAlchemy `Session`, `ingestion`, `retriever`, `prompts`, `llm`, `vector_store`.
- **If it fails:** `AppError` subclasses return structured `{ "error": { "code", "message" } }` JSON (`main.py:L62-L67`). Inside SSE `event_stream()`, errors become `event: error` frames before `event: done` (`chats.py:L321-L348`).

### 3.3 Background Ingestion Worker (`services/ingestion.py`)
- **Why it exists:** Parsing PDFs (~1.5 s/page on image-heavy PDFs per `README.md:L312`) and CPU ONNX embedding would freeze HTTP requests and starve FastAPI's threadpool if run inline (`ingestion.py:L28-L31`). `[VERIFIED]`
- **Inputs:** `document_id: str` submitted via `submit_ingestion(document_id)` to `ThreadPoolExecutor(max_workers=1)`.
- **Outputs:** Progress (`0.0..1.0`) and status updates (`queued -> parsing -> embedding -> ready | failed`) in SQLite + vectors/payloads in Qdrant.
- **Dependencies:** `pdf_parser`, `chunker`, `embeddings`, `vector_store`, `session_scope`.
- **If it fails:** Exceptions are caught in `ingest_document()` (`ingestion.py:L63-L79`) and recorded on the `Document` row (`status="failed"`, `error=...`). If the *process crashes* mid-job, no startup recovery resets `parsing`/`embedding` rows (`NOT IMPLEMENTED`).

### 3.4 Storage Layer (`storage/app.db`, `storage/uploads/`, `storage/qdrant/`)
- **Why it exists:** Separates **System of Record** (SQLite + raw PDFs) from the **Derived Search Index** (Qdrant) (`models.py:L1-L5`). `[VERIFIED]`
- **Inputs / Outputs:** SQLAlchemy ORM transactions (`WAL` mode + `foreign_keys=ON`) and Qdrant `PointStruct` upserts/queries.
- **Dependencies:** Local filesystem (`backend/storage/`).
- **If it fails:** If `qdrant/` is lost or corrupted (e.g. from `synchronous=OFF` during a power loss per `vector_store.py:L79-L82`), chats, messages, saved citations (with their `rects`), and uploaded PDFs are still intact in `app.db` + `uploads/`, and documents can be re-ingested. If `app.db` or `uploads/` is lost, user data is lost.

### 3.5 AI Orchestration & Local Models (`embeddings.py`, `retriever.py`, `prompts.py`, `llm.py`)
- **Why it exists:** Groq has no embeddings endpoint (`README.md:L244-L247`), so retrieval runs locally on CPU via `fastembed` ONNX (`bge-small-en-v1.5`, `Qdrant/bm25`, `ms-marco-MiniLM-L-6-v2`) and only final generation (plus optional follow-up condensing and chat titling) calls Groq. `[VERIFIED]`
- **If it fails:** Missing/invalid `GROQ_API_KEY`, rate limits, or network errors are translated by `llm._translate()` into `ConfigurationError` (503) or `UpstreamError` (502) (`llm.py:L34-L64`). Retrieval can still run offline, but answers cannot be generated without Groq.

---

## 4. End-to-End Data Flow (`VERIFIED`)

```mermaid
sequenceDiagram
    autonumber
    participant U as User
    participant FE as Next.js Frontend
    participant API as FastAPI Routes
    participant ING as Ingestion Worker
    participant DB as SQLite (app.db)
    participant QD as Qdrant Local
    participant GQ as Groq API

    Note over U,QD: Flow A — Document Upload & Indexing
    U->>FE: Drop PDF(s)
    FE->>API: POST /api/documents (XHR multipart)
    API->>DB: Insert Document(status="queued")
    API->>ING: submit_ingestion(doc_id)
    API-->>FE: 200 UploadResult
    loop Every 1200ms while pending
        FE->>API: GET /api/documents
        API-->>FE: Document[] (status, progress)
    end
    ING->>DB: status="parsing" -> parse_pdf + chunk_document
    ING->>DB: status="embedding" -> dense + BM25 batches
    ING->>QD: upsert_chunks(dense, sparse, payload + rects)
    ING->>DB: status="ready", progress=1.0

    Note over U,GQ: Flow B — Question Answering & Citation Highlight
    U->>FE: Ask question (strict or open mode)
    FE->>API: POST /api/chats/{id}/messages (fetch stream)
    API->>DB: Save user Message
    opt Follow-up needs context
        API->>GQ: complete(condense_prompt, 8B)
    end
    API->>QD: hybrid_search (Prefetch dense+BM25 + RRF)
    API->>API: Cross-encoder rerank + floor + dedup
    API-->>FE: SSE event: sources (chunks + rects)
    API->>GQ: stream_chat(system+sources+history+question)
    loop Token stream
        GQ-->>API: delta
        API-->>FE: SSE event: token
    end
    API->>DB: Save assistant Message + Citation rows
    opt First message in chat
        API->>GQ: complete(title_prompt)
        API-->>FE: SSE event: title
    end
    API-->>FE: SSE event: done
    U->>FE: Click [1] CitationBadge
    FE->>API: GET /api/documents/{doc_id}/file
    FE->>FE: Render page + paint HighlightOverlay rects
```

---

## 5. Application Startup Lifecycle (`VERIFIED`)

```mermaid
sequenceDiagram
    participant UV as Uvicorn
    participant APP as main.py lifespan
    participant CFG as config.py
    participant DB as db/session.py
    participant TH as Background Thread
    participant EMB as services/embeddings.py

    UV->>APP: Startup
    APP->>CFG: settings.ensure_dirs() (storage/{uploads,qdrant,models})
    APP->>DB: init_db() -> create_all() + _add_missing_columns()
    APP->>TH: Start daemon thread "warm-embeddings"
    TH->>EMB: warm() under _lock (load/download dense, sparse, reranker)
    APP-->>UV: yield (Server immediately accepts HTTP requests)
    Note over UV,EMB: Early requests needing embeddings block on _lock until warm() finishes
    UV->>APP: Shutdown
    APP->>APP: vector_store.close() (releases Qdrant local directory lock)
```

---

## 6. Deployment Architecture: Current vs. Recommended

### Current Architecture (`VERIFIED`)
```mermaid
flowchart TB
    Dev["Single Host Machine (Windows/macOS/Linux)"]
    N["Next.js Dev/Node Process (:3000)"]
    F["Single Uvicorn Worker (:8000)\n1-thread ingest pool + in-process Qdrant"]
    FS[("Local Folder: backend/storage/")]
    G["Groq Cloud API"]

    Dev --- N
    Dev --- F
    F <--> FS
    F --> G
```

### Recommended Production Evolution (If Scaling Beyond Single-User Local)
*Note: Do not adopt this prematurely — only needed for multi-user, multi-worker, or HA deployment:*
- **API:** Stateless FastAPI behind reverse proxy (multiple workers).
- **Database:** PostgreSQL (with `pgvector` or external Qdrant server) instead of embedded SQLite/Qdrant, removing the single-process Qdrant directory lock.
- **Ingestion Queue:** Redis/RabbitMQ + separate Celery/ARQ worker container so heavy PDF parsing doesn't compete with API request latency or get lost on restart.
- **Object Storage:** S3/MinIO for raw PDFs instead of `backend/storage/uploads/`.

---

## 7. Key Architectural Trade-Offs & Limitations (`VERIFIED`)

1. **Single-process constraint:** Embedded `QdrantClient(path=...)` locks `storage/qdrant`, so scaling Uvicorn via `--workers N` is impossible in the current architecture.
2. **Sync routes + locks:** Routes are `def` (threadpool) rather than `async def`, serialized by `vector_store._lock` (`RLock`) and `embeddings._lock` (`Lock`). Simple and race-safe on one node, but caps parallel vector/embedding throughput.
3. **No auth or user isolation:** All documents and chats live in shared global tables (`models.py:L62-L155`).
4. **Polling vs SSE split:** Ingestion uses `1200ms` polling (`useDocuments.ts:L25-L28`) while chat uses `POST` SSE (`api.ts:L179-L236`). Polling is simple and resilient to page reloads, unlike holding an upload stream open.
5. **No Alembic migrations:** `session.py:L39-L77` can only auto-add *nullable* columns; non-null/column-rename changes require manual SQLite migration.

---

## 8. Questions to Check Understanding

1. If you delete `backend/storage/qdrant/` completely, what survives and what stops working?
2. Why can't you run `uvicorn app.main:app --workers 4` with the current backend design?
3. Why does ingestion use `POST` + status polling, while chat uses `POST` + SSE?
