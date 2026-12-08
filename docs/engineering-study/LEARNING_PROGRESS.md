# Engineering Study Progress Tracker

Repository: `pdf-rag-chat` (Papertrail)
Last updated: 2026-12-06

## Phase Status

| Phase | Topic | Deliverable | Status | Notes |
|---|---|---|---|---|
| Phase 1 | Repository Discovery & Map | [00-repository-map.md](./00-repository-map.md) | `COMPLETED` | Repository mapped and verified against source. |
| Phase 2 | High-Level Architecture | [01-system-architecture.md](./01-system-architecture.md) | `IN PROGRESS` | Interactive walkthrough of foundation architecture & workflow. |
| Phase 3.1–3.3 | Document Ingestion & PDF Extraction | `02-document-ingestion.md` | `NOT STARTED` | |
| Phase 3.4–3.5 | Chunking & Embedding Generation | `03-chunking-and-embeddings.md` | `NOT STARTED` | |
| Phase 3.6 | Vector Storage & Indexing | `04-storage-and-indexing.md` | `NOT STARTED` | |
| Phase 4 | Retrieval Engine (Dense, BM25, Hybrid, Rerank) | `05-retrieval-engine.md` | `NOT STARTED` | |
| Phase 5 | Generation Pipeline & LLM Integration | `06-generation-pipeline.md` | `NOT STARTED` | |
| Phase 6 | Citations & Source Grounding | `07-citations-and-grounding.md` | `NOT STARTED` | |
| Phase 7 | Frontend Engineering | `08-frontend-architecture.md` | `NOT STARTED` | |
| Phase 8 | Production Engineering Review | `09-production-review.md` | `NOT STARTED` | |
| Phase 9 | Testing & RAG Evaluation | `10-testing-and-evaluation.md` | `NOT STARTED` | |
| Phase 10 | System Scalability | `11-scalability.md` | `NOT STARTED` | |
| Phase 11 | Meaningful Engineering Improvements | `12-improvement-roadmap.md` | `NOT STARTED` | |
| Phase 12 | Interview Preparation | `13-interview-questions.md` | `NOT STARTED` | |

## Discovered Bugs / Findings Log
- **First-message `answerMode` drop (`VERIFIED`):** `frontend/src/components/chat/ChatPane.tsx:L104-L109` omits `mode: answerMode` when dispatching `pendingQuestion` after auto-creating a chat.
- **Unlisted script dependency (`VERIFIED`):** `backend/scripts/verify_coordinates.py:L25` imports `pypdfium2`, which is not in `backend/requirements.txt`.
- **Unused API helper (`VERIFIED`):** `getDocumentStatus` in `frontend/src/lib/api.ts:L72-L73` is unused; `useDocuments.ts` polls `listDocuments` instead.
- **Documentation drift (`VERIFIED`):** `plan.md` describes `/chat/[[...id]]` routes and separate `reranker.py`/`sse.ts` files that were consolidated in the actual codebase.
