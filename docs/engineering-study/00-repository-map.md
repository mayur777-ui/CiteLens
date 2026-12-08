# 00 — Repository Map & Phase 1 Discovery

> **Evidence Key:** `VERIFIED` = directly observed in executable source/config; `INFERRED` = reasoned from implementation; `DOCUMENTED` = stated in `README.md` or `plan.md` without runtime/code verification; `NOT IMPLEMENTED` = confirmed absent from codebase; `UNKNOWN` = insufficient evidence.

---

## 1. Problem Being Solved

**Papertrail (`pdf-rag-chat`)** (`frontend/src/app/layout.tsx:L7-L9`, `README.md:L1-L5`) is a local-first PDF Question-Answering (RAG) web application. `[VERIFIED]`

It solves two specific problems:
1. **Multi-document Q&A with local retrieval:** Users upload a library of PDFs, optionally scope a conversation to specific documents, and ask natural-language questions without running external vector DB servers, Docker containers, or PyTorch GPU stacks (`README.md:L19-L21`, `backend/app/services/embeddings.py:L1-L5`, `backend/app/services/vector_store.py:L1-L3`). `[VERIFIED]`
2. **Verifiable visual citations:** Instead of opaque text snippets, every retrieved chunk preserves **normalized per-line bounding boxes (`rects` in `0..1` CropBox coordinates)** so clicking an inline `[1]` badge opens the exact PDF page in an embedded viewer and highlights the supporting lines (`backend/app/services/pdf_parser.py:L1-L20`, `backend/app/services/chunker.py:L141-L172`, `frontend/src/components/pdf/HighlightOverlay.tsx:L13-L67`). `[VERIFIED]`

Intended users: Individual researchers, engineers, students, or reviewers analyzing collections of text-selectable PDFs (e.g., papers, reports, CVs) locally, as there is no multi-user authentication or tenant isolation (`backend/app/db/models.py:L62-L155`, `backend/app/api/routes/documents.py`, `backend/app/api/routes/chats.py`). `[VERIFIED]`

---

## 2. Actual Implementation & Verified Feature Inventory

### Implemented Features (`VERIFIED`)
- **PDF upload & validation:** Multi-file multipart upload (`POST /api/documents`), `%PDF-` magic-byte check, configurable upload cap (`MAX_UPLOAD_MB=50`), per-file rejection reporting (`backend/app/api/routes/documents.py:L36-L109`).
- **Asynchronous background ingestion:** Single-worker `ThreadPoolExecutor(max_workers=1)` processes `queued -> parsing -> embedding -> ready` (or `failed`), reporting progress `0.0..1.0` to SQLite (`backend/app/services/ingestion.py:L28-L136`). Frontend polls `GET /api/documents` every `1200ms` while any document is pending (`frontend/src/hooks/useDocuments.ts:L20-L30`).
- **Geometry-preserving PDF parsing & chunking:** `pdfplumber` `extract_words(use_text_flow=True)` subtracted by `page.bbox` (CropBox origin), sentence-aware splitting with abbreviation/decimal guards, ~1000-char chunks with ~150-char overlap per page, and line-level normalized `[x0, top, x1, bottom]` rects (`backend/app/services/pdf_parser.py:L107-L186`, `backend/app/services/chunker.py:L30-L205`).
- **Hybrid retrieval + cross-encoder reranking:** Local ONNX models via `fastembed` (`BAAI/bge-small-en-v1.5` 384-d dense + `Qdrant/bm25` sparse with Qdrant IDF modifier) fused with Qdrant embedded `Fusion.RRF`, reranked by `Xenova/ms-marco-MiniLM-L-6-v2` cross-encoder, filtered by relevance floor (`-4.0` strict, `-9.0` open) and overlap deduplication (`backend/app/services/embeddings.py`, `backend/app/services/vector_store.py`, `backend/app/services/retriever.py`).
- **Overview / comparative query fallback:** Regex-based `is_overview_question` triggers `sample_by_document` when search hits fall short, spreading `OVERVIEW_TOP_K` (12) opening chunks evenly across selected documents (`backend/app/services/retriever.py:L96-L158`, `L269-L299`).
- **Follow-up query condensing:** Conditional rewrite using `llama-3.1-8b-instant` only when `_needs_condensing` detects anaphora, continuation starters, or `<= 3` words (`backend/app/api/routes/chats.py:L184-L246`).
- **Two answer modes (`strict` vs `open`):** Strictly grounded vs open-knowledge-allowed prompts, persisted per assistant message in `Message.answer_mode` (`backend/app/services/prompts.py:L10-L157`, `backend/app/db/models.py:L37-L50`, `L117`).
- **Streaming SSE over `POST`:** Emits `sources` -> `token`* -> `[title]` -> `done` (or `error`) via `StreamingResponse`, parsed manually with `fetch` + `ReadableStream` on the client (`backend/app/api/routes/chats.py:L273-L359`, `frontend/src/lib/api.ts:L179-L276`).
- **Embedded PDF viewer + citation highlighting:** `react-pdf` with locally hosted `/pdf.worker.min.mjs`, windowed page rendering (`RENDER_WINDOW=2`), zoom (`0.5..2.5`), and animated `HighlightOverlay` (`frontend/src/components/pdf/PdfViewer.tsx`, `PdfDocumentView.tsx`, `HighlightOverlay.tsx`).
- **Persistent library & chats:** SQLite (`WAL` + `foreign_keys=ON`) for `documents`, `chats`, `messages`, `citations` (`backend/app/db/models.py`, `session.py`), with re-ingest (`POST /api/documents/{id}/reingest`) and cascade delete into SQLite + disk + Qdrant (`backend/app/api/routes/documents.py:L144-L170`).

### Documented / Planned vs Not Implemented (`NOT IMPLEMENTED` / Drift)
| Item | Status | Evidence |
|---|---|---|
| Dedicated `/api/documents/{id}/status` polling by UI | `NOT IMPLEMENTED` on frontend | Backend exposes `GET /api/documents/{id}/status` (`backend/app/api/routes/documents.py:L120-L124`), but frontend polls `GET /api/documents` (`frontend/src/hooks/useDocuments.ts:L20-L30`) — `getDocumentStatus` in `frontend/src/lib/api.ts:L72-L73` is unused. |
| URL routing `/chat/[[...id]]` | `NOT IMPLEMENTED` | Mentioned in `plan.md:L138`, but actual app is single-route `src/app/page.tsx` using React `useState` `activeChatId` in `AppShell.tsx:L15`. |
| Separate `reranker.py`, `sse.ts`, `useIngestStatus.ts`, `ResizablePanes.tsx`, `IngestProgress.tsx`, `PdfPage.tsx`, `PdfToolbar.tsx` | `NOT IMPLEMENTED` (consolidated) | Listed in `plan.md:L128-L147`; consolidated into `embeddings.py`, `lib/api.ts`, `useDocuments.ts`, `AppShell.tsx`, `DocumentList.tsx`, `PdfDocumentView.tsx`, `PdfViewer.tsx`. |
| Automated test suite (`pytest`, `jest`, `vitest`, `playwright`) | `NOT IMPLEMENTED` | Zero test files exist in the repo; only manual visual script `backend/scripts/verify_coordinates.py`. |
| Authentication / multi-tenancy / user scoping | `NOT IMPLEMENTED` | No auth middleware, user table, or workspace isolation (`backend/app/main.py`, `backend/app/db/models.py`). |
| `LICENSE` file in repository | `NOT IMPLEMENTED` (missing file) | `README.md:L317-L319` declares `MIT.`, but no `LICENSE` file exists on disk. |
| Docker / container deployment configs | `NOT IMPLEMENTED` | Deliberately omitted (`README.md:L20`). |

---

## 3. Complete Repository Map

| Directory / File | Responsibility | Dependencies | Importance | Classification |
|---|---|---|---|---|
| `.gitignore` | Excludes `.env`, `.venv`, `backend/storage/`, `node_modules`, `.next`, `debug_out/` | — | Supporting | `configuration` |
| `.claude/launch.json` | Local IDE launch config for frontend (`npm --prefix frontend run dev` on port 3000) | Node.js | Supporting | `configuration` |
| `README.md` | Project overview, setup, retrieval/citation notes, troubleshooting, MIT license note | — | Supporting | `supporting` |
| `plan.md` | Original greenfield architecture & build plan (predates implementation; has drift) | — | Supporting | `supporting` |
| `backend/.env.example` | Template for `GROQ_API_KEY`, model, retrieval, chunking, and server settings | — | Critical | `configuration` |
| `backend/requirements.txt` | Python dependencies (`fastapi`, `groq`, `pdfplumber`, `fastembed`, `onnxruntime==1.19.2`, `qdrant-client`, `SQLAlchemy`, `Pillow`) | PyPI | Critical | `configuration` |
| `backend/app/__init__.py` | Package version (`__version__ = "0.1.0"`) | — | Supporting | `supporting` |
| `backend/app/main.py` | FastAPI app factory, CORS, `AppError` handler, `lifespan` (dirs, DB init, background `embeddings.warm()`, Qdrant `close()`) | `fastapi`, `config`, `exceptions`, `logging`, `session`, `embeddings`, `vector_store`, routes | **Critical** | `critical` |
| `backend/app/core/config.py` | `Settings` (`pydantic-settings`) loading `backend/.env`, path derivation (`storage/`), `allowed_models` allow-list | `pydantic`, `pydantic-settings` | **Critical** | `critical` |
| `backend/app/core/exceptions.py` | Domain exception hierarchy (`AppError` -> `NotFoundError`, `ValidationError`, `UnsupportedFileError`, `PayloadTooLargeError`, `NoExtractableTextError`, `ConfigurationError`, `UpstreamError`) | — | Supporting | `supporting` |
| `backend/app/core/logging.py` | Stdout logging formatter; silences `httpx`, `httpcore`, `urllib3`, `PIL`, `pdfminer` to `WARNING` | `logging` | Supporting | `supporting` |
| `backend/app/db/models.py` | SQLAlchemy 2.0 ORM models (`Document`, `Chat`, `Message`, `Citation`) + `AnswerMode` & `DocumentStatus` enums | `sqlalchemy` | **Critical** | `critical` |
| `backend/app/db/session.py` | SQLite engine (`check_same_thread=False`), `WAL` + `foreign_keys=ON` pragma hook, `_add_missing_columns()` lightweight schema helper, `get_session`, `session_scope` | `sqlalchemy`, `config`, `models` | **Critical** | `critical` |
| `backend/app/schemas/chat.py` | Pydantic DTOs: `CitationOut`, `MessageOut`, `ChatSummary`, `ChatDetail`, `ChatCreate`, `ChatUpdate`, `AskRequest` | `pydantic` | Supporting | `supporting` |
| `backend/app/schemas/document.py` | Pydantic DTOs: `DocumentOut`, `DocumentStatusOut`, `UploadResult` | `pydantic` | Supporting | `supporting` |
| `backend/app/api/routes/health.py` | `GET /api/health` returning Groq key presence, default/allowed models, `embeddings_ready` | `fastapi`, `config`, `embeddings` | Supporting | `supporting` |
| `backend/app/api/routes/documents.py` | Document CRUD: `POST /api/documents` (magic byte & size streaming check), `GET`, `GET /{id}/status`, `GET /{id}/file`, `DELETE /{id}`, `POST /{id}/reingest` | `fastapi`, `sqlalchemy`, `models`, `schemas`, `vector_store`, `ingestion` | **Critical** | `critical` |
| `backend/app/api/routes/chats.py` | Chat CRUD + `POST /api/chats/{id}/messages` SSE endpoint, follow-up query condensing (`_search_query`), message/citation persistence, auto-titling (`_maybe_title`) | `fastapi`, `sqlalchemy`, `models`, `schemas`, `llm`, `prompts`, `retriever` | **Critical** | `critical` |
| `backend/app/services/pdf_parser.py` | `parse_pdf` using `pdfplumber` `extract_words`, CropBox normalization, `_build_page_text` with char spans, `NoExtractableTextError` check | `pdfplumber`, `exceptions` | **Critical** | `critical` |
| `backend/app/services/chunker.py` | `split_sentences` (regex + abbreviation/decimal guard), `_pack_sentences`, `words_to_rects` (line grouping + 0..1 normalization), `chunk_document` | `config`, `pdf_parser` | **Critical** | `critical` |
| `backend/app/services/embeddings.py` | Thread-safe lazy singletons for `TextEmbedding` (`bge-small-en-v1.5`), `SparseTextEmbedding` (`Qdrant/bm25`), `TextCrossEncoder` (`ms-marco-MiniLM-L-6-v2`) | `fastembed`, `onnxruntime`, `config` | **Critical** | `critical` |
| `backend/app/services/ingestion.py` | Single-worker `ThreadPoolExecutor` pipeline: parse -> chunk -> batched embed (`EMBED_BATCH=16`) -> Qdrant upsert -> SQLite status/progress updates | `concurrent.futures`, `session`, `pdf_parser`, `chunker`, `embeddings`, `vector_store` | **Critical** | `critical` |
| `backend/app/services/vector_store.py` | Embedded `QdrantClient` (`storage/qdrant`), deterministic UUIDv5 point IDs, SQLite WAL/`synchronous=OFF` internal tuning, `hybrid_search` (Prefetch + RRF), `sample_by_document`, `delete_document` | `qdrant-client`, `config`, `chunker`, `embeddings` | **Critical** | `critical` |
| `backend/app/services/retriever.py` | `retrieve` pipeline: `is_overview_question` regex router, `hybrid_search`, cross-encoder `rerank`, `relevance_floor` cutoff, `_is_duplicate` overlap filter, `_top_up_with_coverage` | `config`, `embeddings`, `vector_store` | **Critical** | `critical` |
| `backend/app/services/prompts.py` | 4 system prompts (`GROUNDED_SYSTEM`, `NO_CONTEXT_SYSTEM`, `OPEN_SYSTEM`, `OPEN_NO_CONTEXT_SYSTEM`), `format_sources`, `build_messages` (`MAX_HISTORY_MESSAGES=8`), `build_condense_prompt`, `build_title_prompt` | `retriever` | **Critical** | `critical` |
| `backend/app/services/llm.py` | Thread-safe `Groq` client singleton, `stream_chat`, `complete`, SDK error translation (`AuthenticationError`, `RateLimitError`, `APIConnectionError`, `BadRequestError`) | `groq`, `config`, `exceptions` | **Critical** | `critical` |
| `backend/scripts/verify_coordinates.py` | Standalone CLI debug script rendering chunk `rects` over PDF pages via `pypdfium2` + `Pillow` | `pypdfium2` (not in `requirements.txt`!), `Pillow`, `pdf_parser`, `chunker` | Testing | `testing` |
| `frontend/.env.local.example` | Template for `NEXT_PUBLIC_API_URL=http://localhost:8000` | — | Critical | `configuration` |
| `frontend/package.json` | Next 15, React 19, TanStack Query v5, Zustand v5, Framer Motion v12, `react-pdf`, `react-markdown`, Tailwind v4, `postinstall` hook | npm | Critical | `configuration` |
| `frontend/package-lock.json` | Exact npm dependency tree lockfile | npm | Supporting | `configuration` |
| `frontend/next.config.ts` | Enables `reactStrictMode` and `transpilePackages: ["react-pdf", "pdfjs-dist"]` | `next` | Supporting | `configuration` |
| `frontend/tsconfig.json` | TypeScript strict mode, `@/* -> ./src/*` path alias | `typescript` | Supporting | `configuration` |
| `frontend/postcss.config.mjs` | Configures `@tailwindcss/postcss` v4 plugin | `@tailwindcss/postcss` | Supporting | `configuration` |
| `frontend/scripts/copy-pdf-worker.mjs` | `postinstall` script copying `pdf.worker.min.mjs` from `node_modules/pdfjs-dist` to `public/` | `pdfjs-dist` | Supporting | `supporting` |
| `frontend/public/pdf.worker.min.mjs` | Copied `pdfjs-dist` Web Worker bundle (~1.37 MB) | `pdfjs-dist` | Supporting | `generated` |
| `frontend/src/app/layout.tsx` | Root HTML shell, Inter font, pre-paint `localStorage` theme script, `<Providers>` | `providers`, `globals.css` | Supporting | `supporting` |
| `frontend/src/app/page.tsx` | Entry page rendering `<AppShell />` | `AppShell` | **Critical** | `critical` |
| `frontend/src/app/providers.tsx` | TanStack `QueryClientProvider` + Radix `TooltipProvider` + theme class sync | `@tanstack/react-query`, `Tooltip`, `useAppStore` | Supporting | `supporting` |
| `frontend/src/app/globals.css` | Tailwind v4 `@theme` design tokens, light/dark variables, `.answer-prose`, `.streaming-caret`, `prefers-reduced-motion` | `tailwindcss` | Supporting | `supporting` |
| `frontend/src/lib/types.ts` | TypeScript interfaces mirroring backend Pydantic schemas & SSE `StreamEvent` union | — | **Critical** | `critical` |
| `frontend/src/lib/api.ts` | Fetch wrapper (`ApiError`), XHR `uploadDocuments` with upload progress, `askQuestion` `AsyncGenerator` SSE parser | `types` | **Critical** | `critical` |
| `frontend/src/lib/utils.ts` | `cn`, `formatBytes`, `formatRelativeTime`, `stripExtension`, `truncate`, `STATUS_LABEL` | `clsx`, `tailwind-merge` | Supporting | `supporting` |
| `frontend/src/store/useAppStore.ts` | Persisted Zustand store (`theme`, `selectedDocumentIds`, `model`, `answerMode`, `sidebarOpen`) + transient viewer state (`viewerOpen`, `activeCitation`, `citationNonce`) | `zustand` | **Critical** | `critical` |
| `frontend/src/hooks/useDocuments.ts` | TanStack Query hooks + conditional 1.2s polling while ingestion is pending | `@tanstack/react-query`, `api`, `useAppStore` | Supporting | `supporting` |
| `frontend/src/hooks/useChats.ts` | TanStack Query hooks for chat CRUD (`useChats`, `useChat`, `useCreateChat`, `useDeleteChat`, `useUpdateChat`) | `@tanstack/react-query`, `api` | Supporting | `supporting` |
| `frontend/src/hooks/useChatStream.ts` | SSE stream state machine (`send`, `stop`, `AbortController`, optimistic `withStreaming`, query invalidation) | `api`, `useChats`, `@tanstack/react-query` | **Critical** | `critical` |
| `frontend/src/components/layout/AppShell.tsx` | Responsive 3-pane layout (`Sidebar`, `ChatPane`, `PdfViewer`) with `react-resizable-panels` (`>1100px`) or slide-over drawer (`<=1100px`) | `Sidebar`, `ChatPane`, `PdfViewer`, `useAppStore`, `react-resizable-panels`, `framer-motion` | **Critical** | `critical` |
| `frontend/src/components/layout/Sidebar.tsx` | Brand header, theme/collapse controls, New Chat button, Library/Chats tabs | `UploadDropzone`, `DocumentList`, `useChats`, `useAppStore` | Supporting | `supporting` |
| `frontend/src/components/documents/UploadDropzone.tsx` | Drag-and-drop / file picker PDF upload + SVG progress ring + rejection/error display | `useDocuments` | Supporting | `supporting` |
| `frontend/src/components/documents/DocumentList.tsx` | Document rows with selection toggle, ingestion progress bar, open/reingest/delete actions, `ConfirmDialog` | `useDocuments`, `useAppStore`, `ConfirmDialog` | Supporting | `supporting` |
| `frontend/src/components/chat/ChatPane.tsx` | Main chat column: health/key banners, auto-scroll thread, chat lazy-creation on first question, composer | `Composer`, `EmptyState`, `MessageBubble`, `useChats`, `useChatStream`, `useDocuments`, `useAppStore` | **Critical** | `critical` |
| `frontend/src/components/chat/MessageBubble.tsx` | User/assistant message rendering, thinking dots, Open-mode badge, copy button | `MarkdownAnswer`, `SourceList`, `Tooltip` | Supporting | `supporting` |
| `frontend/src/components/chat/MarkdownAnswer.tsx` | `ReactMarkdown` + `remark-gfm` with recursive leaf-text walker replacing `[n]` with `<CitationBadge>` (skipping `<code>`) | `react-markdown`, `remark-gfm`, `CitationBadge` | **Critical** | `critical` |
| `frontend/src/components/chat/CitationBadge.tsx` | Interactive `[n]` pill with snippet tooltip and `openCitation(citation)` click handler | `Tooltip`, `useAppStore` | **Critical** | `critical` |
| `frontend/src/components/chat/Composer.tsx` | Auto-growing textarea, Enter/Shift+Enter submit, `ModelPicker`, `ModeSwitch`, stop button, mode-aware footnote | `ModelPicker`, `ModeSwitch`, `useAppStore` | Supporting | `supporting` |
| `frontend/src/components/chat/EmptyState.tsx` | Empty library / empty chat prompts and starter prompt chips | `framer-motion`, `lucide-react` | Supporting | `supporting` |
| `frontend/src/components/chat/ModelPicker.tsx` | Radix dropdown listing `health.available_models` | `@radix-ui/react-dropdown-menu`, `useAppStore`, `api` | Supporting | `supporting` |
| `frontend/src/components/chat/ModeSwitch.tsx` | Radiogroup segmented control (`Documents` / `strict` vs `Open` / `open`) | `Tooltip`, `useAppStore` | Supporting | `supporting` |
| `frontend/src/components/chat/SourceList.tsx` | Collapsible source list below assistant messages; clicking a source opens `openCitation` | `useAppStore` | Supporting | `supporting` |
| `frontend/src/components/pdf/PdfViewer.tsx` | Viewer chrome (zoom, page count, open in new tab, close), active citation banner, dynamic `ssr: false` import of `PdfDocumentView` | `useAppStore`, `PdfDocumentView` | **Critical** | `critical` |
| `frontend/src/components/pdf/PdfDocumentView.tsx` | `react-pdf` `<Document>`/`<Page>`, `ResizeObserver` sizing, `RENDER_WINDOW=2` virtualization, scroll-to-cited-page effect | `react-pdf`, `pdfjs-dist`, `HighlightOverlay`, `api` | **Critical** | `critical` |
| `frontend/src/components/pdf/HighlightOverlay.tsx` | Renders normalized `[x0, top, x1, bottom]` rects scaled by `pageWidth`/`pageHeight` with `mixBlendMode: "multiply"` | `framer-motion` | **Critical** | `critical` |
| `frontend/src/components/ui/Button.tsx` | Styled button primitive with Radix `Slot` | `@radix-ui/react-slot` | Supporting | `supporting` |
| `frontend/src/components/ui/ConfirmDialog.tsx` | Accessible Radix confirmation modal | `@radix-ui/react-dialog`, `Button` | Supporting | `supporting` |
| `frontend/src/components/ui/Tooltip.tsx` | Radix tooltip wrapper | `@radix-ui/react-tooltip` | Supporting | `supporting` |

---

## 4. High-Level Execution Flows (Entry Points)

```mermaid
flowchart LR
    U["Next.js UI (:3000)"] -->|"POST /api/documents (Multipart)"| DOCS["routes/documents.py"]
    DOCS -->|"save PDF + Document row"| DISK["storage/uploads + SQLite"]
    DOCS -->|"submit_ingestion(id)"| ING["services/ingestion.py (1-worker pool)"]
    ING -->|"words + CropBox rects"| PARSE["services/pdf_parser.py"]
    PARSE --> CHUNK["services/chunker.py"]
    CHUNK -->|"dense + BM25 (ONNX)"| EMB["services/embeddings.py"]
    EMB -->|"upsert points + payload"| QD["Qdrant Local (storage/qdrant)"]

    U -->|"POST /api/chats/{id}/messages (SSE)"| CHATS["routes/chats.py"]
    CHATS -->|"_search_query (optional 8B rewrite)"| LLM["services/llm.py (Groq)"]
    CHATS -->|"retrieve()"| RET["services/retriever.py"]
    RET -->|"Prefetch dense+BM25 -> RRF"| QD
    RET -->|"Cross-encoder rerank"| EMB
    CHATS -->|"build_messages + stream_chat"| LLM
    LLM -->|"sources -> token* -> title -> done"| U
```

---

## 5. Critical Files to Understand First

1. `backend/app/core/config.py` — Every tunable threshold, model name, and storage path.
2. `backend/app/db/models.py` & `backend/app/db/session.py` — System of record schema and SQLite concurrency config.
3. `backend/app/services/pdf_parser.py` & `backend/app/services/chunker.py` — The signature feature: word geometry -> chunks -> normalized `rects`.
4. `backend/app/services/ingestion.py` & `backend/app/services/vector_store.py` — Background indexing, Qdrant local RRF + filter quirk, and SQLite durability tuning.
5. `backend/app/services/retriever.py` & `backend/app/services/prompts.py` — Hybrid recall, reranking, overview fallback, and strict vs open grounding.
6. `backend/app/api/routes/chats.py` — SSE orchestration, follow-up condensing, partial-stream persistence.
7. `frontend/src/lib/api.ts` & `frontend/src/hooks/useChatStream.ts` — XHR upload progress and manual `POST` SSE reader.
8. `frontend/src/components/chat/MarkdownAnswer.tsx` & `frontend/src/components/pdf/PdfDocumentView.tsx` & `HighlightOverlay.tsx` — End-to-end citation click-to-highlight loop.

---

## 6. Setup, Environment & Immediate Blockers

### Local Runtime Prerequisites (`VERIFIED` on host)
- Python `3.11.4` (meets `3.11+` requirement in `README.md:L39`)
- Node.js `v22.19.0` & npm `11.15.0` (meets `20+` requirement in `README.md:L40`)

### Blockers Before Running Locally (`VERIFIED` from filesystem check)
1. **Dependencies not installed yet:** Neither `backend/.venv` nor `frontend/node_modules` exists yet.
2. **Environment files missing:** Neither `backend/.env` nor `frontend/.env.local` exists yet (`.env.example` and `.env.local.example` are present). A valid `GROQ_API_KEY` is required for chat generation (`backend/app/api/routes/chats.py:L286-L290`).
3. **First-run ONNX model download (~150 MB):** `fastembed` downloads `BAAI/bge-small-en-v1.5`, `Qdrant/bm25`, and `Xenova/ms-marco-MiniLM-L-6-v2` into `backend/storage/models` on startup (`backend/app/services/embeddings.py:L4-L10`, `backend/app/main.py:L37`).
4. **Windows `onnxruntime` C++ runtime constraint:** `backend/requirements.txt:L17-L23` pins `onnxruntime==1.19.2` to avoid VS2022 redistributable DLL failures.
5. **Debug script dependency gap:** `backend/scripts/verify_coordinates.py:L25` imports `pypdfium2`, which is **not** declared in `backend/requirements.txt:L1-L32`.

### Early Bugs / Technical Risks Spotted During Discovery (`VERIFIED`)
- **First message of a new chat ignores `answerMode` (`open`):** In `frontend/src/components/chat/ChatPane.tsx:L104-L109`, when `chatId` is `null` and a chat is newly created, the `useEffect` dispatches `send(question, { documentIds: selectedDocumentIds, model })` without passing `mode: answerMode` (unlike `handleSend` on `L95-L99`). As a result, `AskRequest.mode` defaults to `"strict"` (`backend/app/schemas/chat.py:L71`) on the first turn of a new chat even if the user selected `Open` mode.
- **No crash recovery for interrupted ingestion:** Documents left in `queued`, `parsing`, or `embedding` when the backend restarts remain stuck in that status in SQLite (`NOT IMPLEMENTED`: startup recovery in `backend/app/main.py:L24-L42`).

---

## 7. Data Structures, Trade-offs, Failure Scenarios & Limitations (Summary)

- **System of record vs derived index:** SQLite (`storage/app.db`) holds `documents`, `chats`, `messages`, and denormalized `citations` (including `rects` and `text`); Qdrant (`storage/qdrant`) is a derived index tuned with `PRAGMA synchronous=OFF` for ~100x faster writes (`backend/app/services/vector_store.py:L71-L111`).
- **Trade-offs:** In-process single-worker ingestion + embedded Qdrant eliminates Docker/Redis/Postgres ops complexity, at the cost of single-process locking (`vector_store._lock`), single-machine scaling, and lack of horizontal concurrency.
- **Limitations:** No OCR for scanned PDFs (`NoExtractableTextError`), no user/workspace auth, no automated tests, no citation-to-claim NLI/verification beyond index bounds checking (`MarkdownAnswer.tsx:L33-L34`).

---

## 8. Questions to Verify Understanding (Phase 1)

1. Why does this repository run embeddings, BM25, and reranking locally with `fastembed` + `QdrantClient(path=...)` while calling Groq only at generation time?
2. Which file is the **system of record**, which store is **derived**, and what breaks vs survives if `backend/storage/qdrant` is deleted?
3. Look at `frontend/src/components/chat/ChatPane.tsx:L95-L109` — what happens on the very first message of a brand-new chat if the user toggled the UI switch to `Open` mode before typing?
