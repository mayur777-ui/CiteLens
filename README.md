# pdf-rag-chat — chat with your PDFs, with citations that prove it

Ask questions across a library of PDFs and get answers where every claim links
back to the exact passage it came from — click a citation and the source page
opens with the sentences highlighted on the original document.

```
Next.js 15 · TypeScript · Tailwind v4 · Framer Motion · react-pdf
        │  REST + SSE
        ▼
FastAPI · Python 3.11
        ├── pdfplumber    text + per-word bounding boxes
        ├── fastembed     dense + BM25 + reranker  (ONNX, CPU, no PyTorch)
        ├── Qdrant        embedded local mode, no Docker
        ├── SQLite        documents, chats, messages, citations
        └── Groq          streaming generation
```

Only generation leaves your machine. Parsing, embedding, search and reranking
all run locally and cost nothing. No Docker, no vector-database service, no
PyTorch download.

## Features

- **Citations you can verify.** Answers carry `[1]`, `[2]` markers; clicking one
  opens the PDF at that page with the supporting lines highlighted.
- **Hybrid retrieval.** Dense embeddings plus BM25, fused with Reciprocal Rank
  Fusion, then rescored by a cross-encoder.
- **Two answer modes.** Confine the assistant to your documents, or let it add
  its own knowledge — clearly labelled either way.
- **Persistent library.** Many PDFs, per-chat document scoping, chats saved and
  resumable.
- **Streaming answers** over SSE, with live ingestion progress.

## Prerequisites

| Requirement | Notes |
|---|---|
| **Python 3.11+** | |
| **Node.js 20+** | |
| **Groq API key** | Free at [console.groq.com/keys](https://console.groq.com/keys) |

## Setup

### 1. Backend

```bash
cd backend
python -m venv .venv
```

Install dependencies — pick the line for your platform:

```bash
# Windows
.venv\Scripts\python.exe -m pip install -r requirements.txt

# macOS / Linux
.venv/bin/python -m pip install -r requirements.txt
```

Add your key: copy `.env.example` to `.env` and replace the placeholder.

```
GROQ_API_KEY=gsk_your_real_key_here
```

The key stays server-side and is never sent to the browser.

Run it:

```bash
# Windows
.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000

# macOS / Linux
.venv/bin/python -m uvicorn app.main:app --reload --port 8000
```

> **First run downloads ~150 MB** of ONNX models into `backend/storage/models`.
> The server starts immediately and warms them on a background thread, so the
> first question may wait a few seconds. Later runs load from disk.

### 2. Frontend

```bash
cd frontend
npm install
```

`npm install` also copies the pdf.js worker into `public/` — see
[scripts/copy-pdf-worker.mjs](frontend/scripts/copy-pdf-worker.mjs). Serving the
worker locally rather than from a CDN is what prevents the single most common
react-pdf failure: a worker that does not match the installed `pdfjs-dist`.

Copy `.env.local.example` to `.env.local` (the default backend URL is usually
correct), then:

```bash
npm run dev
```

Open <http://localhost:3000>.

## How it works

### Ingestion

`pdfplumber` extracts every word with its bounding box. Words are joined into
page text alongside a character-offset map, split into sentences, then packed
into ~1000-character chunks with 150 characters of overlap. Each chunk maps back
to the words it covers, which are grouped into visual lines and stored as
**normalised rectangles** (0–1 of the page box) — resolution independent, so the
frontend can scale them to any zoom.

Coordinates account for the CropBox origin and page rotation, since viewers
render the CropBox while word coordinates are absolute in MediaBox space.

Verify it yourself — this renders the rectangles onto the pages as an image:

```bash
cd backend
.venv/bin/python scripts/verify_coordinates.py "path/to/file.pdf" --start 1 --pages 3
```

Boxes should sit snugly over lines of text. If they are offset or flipped, the
geometry handling in `app/services/pdf_parser.py` is wrong.

### Retrieval

1. **Hybrid recall** — dense vectors (`bge-small-en-v1.5`) catch paraphrase;
   BM25 catches exact names, figures and part numbers that embeddings blur.
   Qdrant fuses both with Reciprocal Rank Fusion.
2. **Cross-encoder rerank** — `ms-marco-MiniLM-L-6-v2` rescores the top ~25
   candidates reading query and chunk together.
3. **Relevance floor** — if nothing clears `RELEVANCE_FLOOR`, no context is
   sent and the model is told to say it could not find an answer. This is what
   keeps it from inventing one.

**Overview questions take a different path.** *"Summarise these"*, *"read those
CVs"*, *"compare the candidates"* name no topic, so BM25 has nothing to match
and the cross-encoder has nothing to score against — every chunk lands near −10,
far below the floor, and the user is told nothing was found about documents that
are sitting right there. When a question looks like an overview *and* search came
back short, the result is topped up with the opening chunks of each selected
document. Search hits are always kept and come first, so a normal question
misread as an overview can only gain context, never lose it.

Comparative questions — *"whose CV is better?"*, *"who is most likely to get
hired?"* — take the same path. They read like ordinary questions but can only be
answered by weighing every document against the others.

Follow-up questions are rewritten into standalone queries first, so *"And its
complexity?"* still retrieves. That rewrite is skipped unless the question
actually depends on earlier turns: asked to condense something already
self-contained, the model tends to drag in entities from whatever was discussed
before, which silently poisons retrieval.

### Two answer modes

A switch in the composer decides how far the assistant may go beyond your files.

| | **Documents** (default) | **Open** |
|---|---|---|
| Facts | Only from your PDFs, each cited | From your PDFs *and* the model's own knowledge |
| Outside knowledge | Not allowed | Allowed, explicitly labelled |
| Nothing relevant found | Says so, declines to answer | Answers anyway, flags that it is not from your documents |
| Relevance floor | `RELEVANCE_FLOOR` (−4.0) | `OPEN_RELEVANCE_FLOOR` (−9.0) |

The looser floor in Open mode is deliberate. The strict floor exists to force an
"I don't know" when nothing is relevant enough — which is exactly the behaviour
Open mode is meant to relax. With it lowered, a loosely related passage becomes
useful rather than dangerous.

Retrieval, citations and highlighting work identically in both. The mode is
stored on each message, so reopening an old chat still shows which answers were
allowed outside knowledge — answers written in Open mode carry a badge.

### Grounding vs. reasoning

Grounding a model is easy to overdo. An early version of the system prompt said
"do not infer beyond what the text states", which stopped hallucination but also
stopped thinking: asked *"whose CV is stronger?"* the assistant refused, because
no single passage says who is stronger. That is the wrong trade for a document
library — comparing is most of the point.

The prompt now separates the two. **Facts** may come only from the sources and
must carry a citation. **Conclusions** drawn from those facts — comparisons,
rankings, judgements — are expected, as long as the evidence under them is cited
and the assessment is distinguishable from what the documents actually say.

The refusal path still exists, but it is reserved for questions the sources
genuinely do not touch.

### Citations

The prompt numbers each source `[1]`, `[2]`… and requires a marker on every
claim. The stream sends a `sources` event first (with rectangles), then tokens.
The frontend rewrites `[n]` into a clickable badge. Citations are stored
alongside the message, so reopening an old chat restores working highlights.

## Configuration

All optional settings live in `backend/.env` — see
[`.env.example`](backend/.env.example) for the full list.

| Variable | Default | Purpose |
|---|---|---|
| `GROQ_MODEL` | `llama-3.3-70b-versatile` | Default model (switchable in the UI) |
| `RETRIEVAL_CANDIDATES` | `25` | Chunks fetched before reranking |
| `RETRIEVAL_TOP_K` | `6` | Chunks sent to the model |
| `RELEVANCE_FLOOR` | `-4.0` | Reranker logit below which context is dropped |
| `OVERVIEW_TOP_K` | `12` | Chunks for "summarise these", split across documents |
| `OPEN_RELEVANCE_FLOOR` | `-9.0` | Looser floor used in Open mode |
| `CHUNK_SIZE` / `CHUNK_OVERLAP` | `1000` / `150` | Chunking, in characters |
| `MAX_UPLOAD_MB` | `50` | Per-file upload cap |

## Layout

```
backend/
  app/
    core/       config, logging, error types
    db/         SQLAlchemy models + session
    api/routes/ documents, chats, health
    services/   pdf_parser, chunker, embeddings (dense/sparse/rerank),
                vector_store, retriever, llm, prompts, ingestion
  scripts/      verify_coordinates.py
  storage/      uploads, qdrant, models, app.db   (gitignored)
frontend/
  src/
    app/          layout, page, globals.css
    components/   layout, documents, chat, pdf, ui
    hooks/        useDocuments, useChats, useChatStream
    lib/          api client, types, utils
    store/        zustand state
```

SQLite is the system of record. The Qdrant index is derived and can be rebuilt
by re-ingesting a document ("Try again" on a failed row, or delete and re-upload).

## Design notes

**Why Groq only generates.** Groq has no embeddings endpoint — its API covers
chat, audio, batches, files and fine-tuning. All retrieval therefore runs
locally, which also means it is free and works offline apart from the final
generation call.

**Why fastembed over sentence-transformers.** ONNX runtime, no PyTorch: ~150 MB
instead of ~2.5 GB, and it provides dense, sparse BM25 *and* cross-encoder
reranking from one dependency.

**Why Qdrant in embedded mode.** Native sparse-vector support and built-in RRF
fusion, so hybrid search needs no hand-rolled glue — and it runs in-process, so
there is no server to deploy. One catch worth knowing: in local mode a top-level
`query_filter` is silently ignored on fusion queries, so the filter must be
attached to each `Prefetch` branch. Getting that wrong leaks chunks from
documents the user did not select, with no error to warn you.

**Why pdfplumber over PyMuPDF.** MIT-licensed rather than AGPL, and
`extract_words()` exposes the per-word coordinates the highlighting depends on.

## Troubleshooting

#### `DLL load failed while importing onnxruntime_pybind11_state`

onnxruntime ≥ 1.20 needs the VS2022 C++ runtime (14.38+). `requirements.txt`
pins `onnxruntime==1.19.2`, which works with the older VS2019 redistributable.
Install the latest [Visual C++ Redistributable](https://aka.ms/vs/17/release/vc_redist.x64.exe)
if you want to raise that pin.

#### `'.venv' is not recognized as an internal or external command`

You are in `cmd.exe`, which reads `/` as the start of a switch. Use backslashes.
PowerShell accepts either, but has no `&&` — chain commands with `;`.

#### "This PDF contains no selectable text"

The file is a scan. Run it through OCR (e.g. OCRmyPDF) and upload the result —
without a text layer there are no coordinates to cite.

#### The PDF pane stays blank

The worker in `public/` must match the installed `pdfjs-dist`. Re-run
`npm install`, or `node scripts/copy-pdf-worker.mjs` directly.

#### Answers say nothing relevant was found

Check the document shows *Ready* in the sidebar, and that your selection isn't
scoped to the wrong file — the header shows what is being searched. Lowering
`RELEVANCE_FLOOR` widens what qualifies.

If it happens on a *broad* request like "summarise these", that is the overview
path failing to trigger. Phrase it so it names the documents ("summarise **these
documents**") — the trigger needs both an overview verb and a reference to the
files. Backend logs show which path ran: `Overview: N chunks across M
document(s)` versus `Retrieved N/M chunks`.

#### Answers mention things from an unrelated earlier question

Retrieval condenses follow-ups against the conversation, so a chat that switches
topics can carry entities across. Start a new chat per topic.

#### Dev server errors with "Could not find the module … in the React Client Manifest"

`npm run build` and `npm run dev` share the `.next` directory, so running a
production build while the dev server is up corrupts its manifest. Stop the dev
server, delete `frontend/.next`, and start it again.

#### Ingestion feels slow

Parsing is the bottleneck (~1.5 s/page on image-heavy PDFs); embedding runs on
CPU. Both report live progress. Vector writes are fast because the local Qdrant
store is switched to WAL with relaxed sync — a deliberate trade documented in
`app/services/vector_store.py`, safe because the index is rebuildable.

## License

MIT.
