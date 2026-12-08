/** Typed client for the FastAPI backend. */

import type {
  AnswerMode,
  ChatDetail,
  ChatSummary,
  Document,
  DocumentStatusUpdate,
  Health,
  Message,
  StreamEvent,
  UploadResult,
} from "./types";

export const API_BASE =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "") ?? "http://localhost:8000";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly code: string = "error",
    readonly status: number = 0,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function toApiError(response: Response): Promise<ApiError> {
  let message = `Request failed (${response.status})`;
  let code = "http_error";
  try {
    const body = await response.json();
    if (body?.error?.message) {
      message = body.error.message;
      code = body.error.code ?? code;
    } else if (typeof body?.detail === "string") {
      message = body.detail;
    }
  } catch {
    /* non-JSON body — keep the generic message */
  }
  return new ApiError(message, code, response.status);
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, init);
  } catch {
    throw new ApiError(
      "Cannot reach the backend. Is it running on " + API_BASE + "?",
      "network_error",
    );
  }

  if (!response.ok) throw await toApiError(response);
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

/* -------------------------------------------------------------------------
   Health
   ------------------------------------------------------------------------- */
export const getHealth = () => request<Health>("/api/health");

/* -------------------------------------------------------------------------
   Documents
   ------------------------------------------------------------------------- */
export const listDocuments = () => request<Document[]>("/api/documents");

export const getDocumentStatus = (id: string) =>
  request<DocumentStatusUpdate>(`/api/documents/${id}/status`);

export const deleteDocument = (id: string) =>
  request<void>(`/api/documents/${id}`, { method: "DELETE" });

export const reingestDocument = (id: string) =>
  request<DocumentStatusUpdate>(`/api/documents/${id}/reingest`, {
    method: "POST",
  });

export const documentFileUrl = (id: string) =>
  `${API_BASE}/api/documents/${id}/file`;

/**
 * Upload with progress.
 *
 * Uses XMLHttpRequest rather than fetch because fetch still cannot report
 * upload progress, and the dropzone's progress ring depends on it.
 */
export function uploadDocuments(
  files: File[],
  onProgress?: (fraction: number) => void,
): Promise<UploadResult> {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    files.forEach((file) => form.append("files", file, file.name));

    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${API_BASE}/api/documents`);

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress?.(event.loaded / event.total);
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText) as UploadResult);
        } catch {
          reject(new ApiError("The server returned an unreadable response."));
        }
      } else {
        let message = `Upload failed (${xhr.status})`;
        let code = "upload_failed";
        try {
          const body = JSON.parse(xhr.responseText);
          if (body?.error?.message) {
            message = body.error.message;
            code = body.error.code ?? code;
          }
        } catch {
          /* keep the generic message */
        }
        reject(new ApiError(message, code, xhr.status));
      }
    };

    xhr.onerror = () =>
      reject(new ApiError("Cannot reach the backend.", "network_error"));
    xhr.onabort = () => reject(new ApiError("Upload cancelled.", "aborted"));

    xhr.send(form);
  });
}

/* -------------------------------------------------------------------------
   Chats
   ------------------------------------------------------------------------- */
export const listChats = () => request<ChatSummary[]>("/api/chats");

export const getChat = (id: string) => request<ChatDetail>(`/api/chats/${id}`);

export const listMessages = (id: string) =>
  request<Message[]>(`/api/chats/${id}/messages`);

export const createChat = (documentIds: string[] = []) =>
  request<ChatDetail>("/api/chats", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ document_ids: documentIds }),
  });

export const updateChat = (
  id: string,
  patch: { title?: string; document_ids?: string[] },
) =>
  request<ChatSummary>(`/api/chats/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });

export const deleteChat = (id: string) =>
  request<void>(`/api/chats/${id}`, { method: "DELETE" });

/* -------------------------------------------------------------------------
   Streaming answers (SSE over POST)
   ------------------------------------------------------------------------- */

/**
 * Ask a question and yield parsed events as they arrive.
 *
 * EventSource cannot POST, so we read the response body ourselves. The parser
 * buffers until a blank line so an event split across network chunks is never
 * mis-parsed.
 */
export async function* askQuestion(
  chatId: string,
  body: {
    question: string;
    document_ids?: string[];
    model?: string;
    mode?: AnswerMode;
  },
  signal?: AbortSignal,
): AsyncGenerator<StreamEvent> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE}/api/chats/${chatId}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if ((error as Error).name === "AbortError") return;
    throw new ApiError(
      `Cannot reach the backend. Is it running on ${API_BASE}?`,
      "network_error",
    );
  }

  if (!response.ok) throw await toApiError(response);
  if (!response.body) throw new ApiError("The server sent an empty response.");

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });

      // Events are separated by a blank line; tolerate CRLF. Anything after the
      // last delimiter is a partial event and stays buffered for the next read.
      for (;;) {
        const boundary = /\r?\n\r?\n/.exec(buffer);
        if (!boundary) break;

        const raw = buffer.slice(0, boundary.index);
        buffer = buffer.slice(boundary.index + boundary[0].length);

        const parsed = parseEvent(raw);
        if (parsed) yield parsed;
      }
    }
  } finally {
    // Stops the backend generator when the user aborts or navigates away.
    reader.cancel().catch(() => {});
  }
}

function parseEvent(raw: string): StreamEvent | null {
  let event = "message";
  const dataLines: string[] = [];

  for (const line of raw.split(/\r?\n/)) {
    if (line.startsWith("event:")) event = line.slice(6).trim();
    else if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
  }
  if (!dataLines.length) return null;

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(dataLines.join("\n"));
  } catch {
    return null;
  }

  switch (event) {
    case "sources":
      return { type: "sources", sources: (payload.sources ?? []) as never };
    case "token":
      return { type: "token", text: String(payload.text ?? "") };
    case "title":
      return { type: "title", title: String(payload.title ?? "") };
    case "error":
      return {
        type: "error",
        code: String(payload.code ?? "error"),
        message: String(payload.message ?? "Something went wrong."),
      };
    case "done":
      return {
        type: "done",
        message_id: (payload.message_id as string | null) ?? null,
      };
    default:
      return null;
  }
}
