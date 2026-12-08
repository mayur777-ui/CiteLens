/** Mirrors the backend Pydantic schemas. */

export type DocumentStatus =
  | "queued"
  | "parsing"
  | "embedding"
  | "ready"
  | "failed";

export interface Document {
  id: string;
  filename: string;
  size_bytes: number;
  status: DocumentStatus;
  progress: number;
  error: string | null;
  page_count: number;
  chunk_count: number;
  created_at: string;
}

export interface DocumentStatusUpdate {
  id: string;
  status: DocumentStatus;
  progress: number;
  error: string | null;
  page_count: number;
  chunk_count: number;
}

export interface UploadResult {
  documents: Document[];
  rejected: { filename: string; reason: string }[];
}

/**
 * A retrieved source backing an answer.
 *
 * `rects` are normalised [x0, top, x1, bottom] in 0..1, relative to the page
 * box — multiply by the rendered page size to position a highlight.
 */
export interface Citation {
  number: number;
  document_id: string;
  filename: string;
  page: number; // 0-based
  chunk_index: number;
  text: string;
  rects: number[][];
  score: number;
}

/**
 * How much freedom the model had when answering.
 *
 * `strict` — documents only; declines what they do not cover.
 * `open`   — may add its own knowledge, labelled as not coming from the files.
 */
export type AnswerMode = "strict" | "open";

export interface Message {
  id: string;
  role: "user" | "assistant";
  content: string;
  model: string | null;
  /** Null on user messages, and on answers written before the switch existed. */
  answer_mode: AnswerMode | null;
  created_at: string;
  citations: Citation[];
}

export interface ChatSummary {
  id: string;
  title: string;
  document_ids: string[];
  created_at: string;
  updated_at: string;
}

export interface ChatDetail extends ChatSummary {
  messages: Message[];
}

export interface Health {
  status: string;
  groq_key_configured: boolean;
  model: string;
  available_models: string[];
  embeddings_ready: boolean;
}

export interface ApiErrorBody {
  error: { code: string; message: string };
}

/** Events emitted by the streaming answer endpoint. */
export type StreamEvent =
  | { type: "sources"; sources: Citation[] }
  | { type: "token"; text: string }
  | { type: "title"; title: string }
  | { type: "error"; code: string; message: string }
  | { type: "done"; message_id: string | null };
