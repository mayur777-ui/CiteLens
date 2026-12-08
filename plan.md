# RAG PDF Chatbot — Next.js + Python + Groq

## Context

`G:\RAG project` is currently empty — this is a greenfield build. The goal is a
production-quality RAG chatbot: upload PDFs, ask questions, and get answers with
**verifiable citations** that jump to and highlight the exact passage in the
original PDF.

Two facts discovered during research drive the architecture:

1. **Groq has no embeddings endpoint.** Its API reference covers chat, audio,
   batches, files, and fine-tuning only. Groq is therefore the *generation* layer
   exclusively; retrieval must be handled locally.
2. **Node.js is not installed** on this machine (checked PATH, Program Files,
   nvm/fnm/nvs). Python 3.11.0 is present. Node 22 LTS must be installed before
   frontend work begins — this is a hard prerequisite.

Chosen scope (confirmed with user): embedded PDF viewer with passage
highlighting, a persistent multi-document library, and hybrid retrieval with
cross-encoder reranking.

## Architecture

```
Next.js 15 (TS, Tailwind v4, Framer Motion, react-pdf)
        │  REST + SSE
        ▼
FastAPI (Python 3.11)
        ├── pdfplumber      → text + per-word bounding boxes
        ├── fastembed       → dense (bge-small) + sparse (BM25) + reranker, all ONNX/CPU
        ├── Qdrant local    → embedded vector store, no Docker
        ├── SQLite          → documents, chats, messages, citations
        └── Groq SDK        → streaming chat completion
```

Everything except Groq generation runs locally and free. No Docker required.

### Why these picks

- **fastembed** over sentence-transformers: ONNX runtime, no PyTorch, ~150MB
  total vs ~2.5GB. Provides dense, sparse-BM25, *and* cross-encoder reranking
  from one dependency.
- **Qdrant in local/embedded mode** (`QdrantClient(path=...)`) over Chroma:
  native sparse-vector support and built-in RRF fusion, so hybrid search needs no
  hand-rolled glue. Runs in-process, no server.
- **pdfplumber** over PyMuPDF: MIT-licensed (PyMuPDF is AGPL) and exposes
  `extract_words()` with coordinates, which the highlighting feature depends on.
  If ingestion proves too slow on large PDFs, PyMuPDF is a drop-in swap behind
  the `pdf_parser` interface — but only if the AGPL terms are acceptable.

## The hard part: citation → PDF highlight

This is the feature with real engineering risk, so it is specified precisely.

**At ingestion** (`services/pdf_parser.py` + `services/chunker.py`):

1. Per page, `page.extract_words(use_text_flow=True)` yields
   `{text, x0, x1, top, bottom}` plus `page.width` / `page.height`.
2. Join words into page text while building a `char_offset → word_index` map.
3. Split into sentences, then pack sentences into ~1000-char chunks with ~150-char
   overlap. Each chunk records its word-index span.
4. Cluster the chunk's words into visual lines (round `top` to a tolerance), and
   emit **one rect per line**: `[min x0, min top, max x1, max bottom]`.
5. Normalize every rect by page width/height → values in `0..1`, resolution
   independent.

Stored in the Qdrant payload: `{document_id, page, chunk_index, text, rects}`.

**At render** (`components/pdf/HighlightOverlay.tsx`): react-pdf reports the
rendered page's pixel dimensions; overlay absolutely-positioned divs at
`left: x0*W, top: y0*H, width: (x1-x0)*W, height: (y1-y0)*H`.

pdfplumber's `top` origin is the page top-left, matching pdf.js viewport
coordinates — no Y-flip needed. **Edge cases to handle explicitly:** rotated
pages (`page.rotation`) and non-zero cropbox offsets; both must be normalized
against the same box pdf.js renders.

### Citation round-trip

1. Retrieval returns ranked chunks.
2. Prompt embeds them numbered: `[1] (report.pdf, p.12): <text>`.
3. System prompt requires `[n]` markers and forbids uncited claims.
4. Backend emits an SSE `sources` event **first** (full chunk metadata incl.
   rects), then streams `token` events, then `done`.
5. Frontend markdown renderer rewrites `[n]` into a `<CitationBadge>`.
6. Click → opens the PDF pane, jumps to the page, paints the highlight rects,
   scrolls into view.
7. Citations persist to SQLite alongside the message, so reopening a chat
   restores clickable highlights.

## Retrieval pipeline (`services/retriever.py`)

1. Dense query via `BAAI/bge-small-en-v1.5` (384-dim) + sparse via `Qdrant/bm25`.
2. Qdrant `query_points` with `prefetch` on both vectors and `Fusion.RRF`,
   filtered to the selected `document_id`s. Fetch top ~25.
3. Rerank with fastembed `TextCrossEncoder` (`Xenova/ms-marco-MiniLM-L-6-v2`),
   keep top ~6.
4. Drop chunks below a relevance floor; if nothing survives, the LLM is
   instructed to say it cannot answer from the documents rather than guess.

**Verification risk:** Qdrant *local* mode's support for `prefetch` + RRF fusion
must be confirmed early (step 1 of Phase 2 below). If unsupported in the pinned
version, fall back to two separate queries fused with a ~15-line Python RRF
helper — same results, negligible cost. Do not let this block progress.

## Project structure

```
G:\RAG project\
├─ README.md                     setup, first-run notes, troubleshooting
├─ .gitignore
├─ backend/
│  ├─ .env.example               GROQ_API_KEY=...   ← user fills real .env here
│  ├─ requirements.txt
│  └─ app/
│     ├─ main.py                 app factory, CORS, routers, lifespan warmup
│     ├─ core/config.py          pydantic-settings, reads backend/.env
│     ├─ core/{logging,exceptions}.py
│     ├─ db/{session,models}.py  SQLAlchemy 2.0: Document, Chat, Message, Citation
│     ├─ schemas/{document,chat}.py
│     ├─ api/routes/{documents,chats,health}.py
│     └─ services/
│        ├─ pdf_parser.py        words + coords + page dims
│        ├─ chunker.py           sentence packing + rect mapping
│        ├─ embeddings.py        fastembed singletons (dense/sparse/reranker)
│        ├─ vector_store.py      Qdrant local: upsert, hybrid query, delete-by-doc
│        ├─ reranker.py
│        ├─ retriever.py         orchestration
│        ├─ llm.py               Groq streaming client
│        ├─ prompts.py           system prompt + source formatting
│        └─ ingestion.py         background pipeline, status transitions
│     └─ storage/                gitignored: uploads/, qdrant/, app.db
└─ frontend/
   ├─ .env.local.example         NEXT_PUBLIC_API_URL=http://localhost:8000
   ├─ public/pdf.worker.min.mjs  copied locally — never a CDN
   └─ src/
      ├─ app/{layout,page,globals.css}, app/chat/[[...id]]/page.tsx
      ├─ components/
      │  ├─ layout/    AppShell, ResizablePanes, Sidebar
      │  ├─ documents/ UploadDropzone, DocumentList, IngestProgress
      │  ├─ chat/      ChatThread, MessageBubble, MarkdownRenderer,
      │  │             CitationBadge, Composer, ModelPicker, EmptyState
      │  ├─ pdf/       PdfViewer, PdfPage, HighlightOverlay, PdfToolbar
      │  └─ ui/        shadcn primitives
      ├─ hooks/  useChatStream, useDocuments, useIngestStatus
      ├─ lib/    api.ts, sse.ts, types.ts, utils.ts
      └─ store/  useAppStore.ts (zustand)
```

## API surface

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/documents` | multipart upload → returns doc with `status: queued` |
| GET | `/api/documents` | library list |
| GET | `/api/documents/{id}/status` | polled during ingestion (progress %, stage) |
| GET | `/api/documents/{id}/file` | raw PDF bytes for the viewer |
| DELETE | `/api/documents/{id}` | removes file, DB rows, and Qdrant points |
| POST | `/api/chats` · GET · GET `/{id}` · DELETE | chat CRUD |
| POST | `/api/chats/{id}/messages` | **SSE stream**: `sources` → `token`* → `done` |

Ingestion runs as a FastAPI background task moving through
`queued → parsing → embedding → ready` (or `failed` with a stored error).
The frontend polls status; only chat streaming uses SSE.

## UI/UX direction

Three resizable panes: **library sidebar** · **chat thread** · **PDF viewer**
(collapsed until a citation is clicked, then springs open).

- Dark-first theme with a light variant, one accent hue, generous whitespace,
  Geist/Inter typography.
- **Motion, all subtle:** messages fade-slide in on arrival; a blinking cursor
  during streaming; citation badges lift on hover and pulse once when their
  highlight lands; PDF pane springs in via Framer Motion layout animation;
  highlight rects fade in staggered; upload dropzone has a progress ring;
  skeleton loaders instead of spinners.
- Respect `prefers-reduced-motion` throughout.
- Real states, not afterthoughts: empty library, ingesting, ingestion failed,
  no-relevant-chunks, Groq rate-limit/error, offline.
- Model picker in the composer: `llama-3.3-70b-versatile` (default),
  `openai/gpt-oss-120b`, `llama-3.1-8b-instant` — all 131k context.

## Build order

**Phase 1 — Foundation.** Repo skeleton, `.gitignore`, both `.env.example`
files, `requirements.txt`, FastAPI app factory + health route, config loading.
Confirm the server boots and reads `GROQ_API_KEY`.

**Phase 2 — Ingestion core (highest risk, do first).**
Verify Qdrant local-mode RRF support, then build `pdf_parser` → `chunker` →
`embeddings` → `vector_store`. Prove correctness with a script that ingests a
real PDF and dumps chunk rects as a debug image overlay — *do not move on until
highlight coordinates are visually confirmed correct.*

**Phase 3 — Retrieval + generation.** `retriever`, `prompts`, `llm`, the SSE
message endpoint. Validate end-to-end with `curl` before any UI exists.

**Phase 4 — Persistence.** SQLAlchemy models, document/chat CRUD routes,
citation storage, delete-cascade into Qdrant.

**Phase 5 — Frontend shell.** *(Requires Node 22 LTS installed.)* Next.js app,
Tailwind v4, shadcn/ui, layout panes, design tokens, API client.

**Phase 6 — Chat + documents UI.** Upload dropzone, library, streaming chat via
SSE, markdown rendering, citation badges.

**Phase 7 — PDF viewer.** react-pdf with a locally-hosted worker, page
navigation, and the highlight overlay wired to citation clicks.

**Phase 8 — Polish.** Animations, reduced-motion, error/empty states,
responsive behavior, README.

## Verification

- **Coordinate accuracy (the make-or-break check):** ingest a multi-page PDF,
  render a debug overlay of chunk rects, and confirm boxes land on the right
  text. Repeat with a rotated-page PDF and a scanned/image-only PDF (the latter
  must fail gracefully with a clear "no extractable text" message).
- **Retrieval quality:** ask a question whose answer hinges on an exact figure or
  proper noun — hybrid + rerank should beat vector-only. Ask an off-document
  question and confirm the model declines instead of hallucinating.
- **Citation round-trip:** click every badge in an answer; each must open the
  correct page with the highlight over the text that actually supports the claim.
- **Persistence:** restart the backend, reopen a chat — messages, citations, and
  working highlights must all survive.
- **Streaming:** tokens appear incrementally; abort mid-stream leaves no partial
  garbage in SQLite.
- **Lifecycle:** delete a document → its points leave Qdrant and it stops
  appearing in retrieval.
- Run the app with `uvicorn app.main:app --reload` and `npm run dev`, and drive
  the real UI in the browser to confirm behavior rather than trusting unit tests
  alone.

## Notes / gotchas

- First backend run downloads ~150MB of ONNX models; warm them in the FastAPI
  lifespan so the first query isn't slow. Document this in the README.
- `GROQ_API_KEY` lives only in `backend/.env` and is never exposed to the
  browser — all Groq calls are server-side. `.env` is gitignored; `.env.example`
  is committed.
- Pin the `pdfjs-dist` version to match `react-pdf`'s expectation and copy the
  worker into `public/` — version mismatch is the most common react-pdf failure.
- Cap upload size and validate the PDF magic bytes server-side.