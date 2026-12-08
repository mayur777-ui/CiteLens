"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";

import { ApiError, askQuestion } from "@/lib/api";
import type { AnswerMode, Citation, Message } from "@/lib/types";
import { chatKey, chatsKey } from "./useChats";

/** The in-flight assistant turn, rendered optimistically while it streams. */
export interface StreamingState {
  question: string;
  answer: string;
  sources: Citation[];
  error: string | null;
  /** Carried so the answer is badged while it streams, not only once saved. */
  mode: AnswerMode;
}

export function useChatStream(chatId: string | null) {
  const client = useQueryClient();
  const [streaming, setStreaming] = useState<StreamingState | null>(null);
  const [isStreaming, setIsStreaming] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  // Abort an in-flight answer if the user navigates away mid-stream.
  useEffect(() => {
    return () => abortRef.current?.abort();
  }, [chatId]);

  const stop = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
  }, []);

  const send = useCallback(
    async (
      question: string,
      options: {
        documentIds?: string[];
        model?: string;
        mode?: AnswerMode;
      } = {},
    ) => {
      if (!chatId || isStreaming) return;

      const controller = new AbortController();
      abortRef.current = controller;

      setIsStreaming(true);
      setStreaming({
        question,
        answer: "",
        sources: [],
        error: null,
        mode: options.mode ?? "strict",
      });

      try {
        const events = askQuestion(
          chatId,
          {
            question,
            document_ids: options.documentIds,
            model: options.model,
            mode: options.mode,
          },
          controller.signal,
        );

        for await (const event of events) {
          switch (event.type) {
            case "sources":
              setStreaming((prev) =>
                prev ? { ...prev, sources: event.sources } : prev,
              );
              break;
            case "token":
              setStreaming((prev) =>
                prev ? { ...prev, answer: prev.answer + event.text } : prev,
              );
              break;
            case "title":
              client.invalidateQueries({ queryKey: chatsKey });
              break;
            case "error":
              setStreaming((prev) =>
                prev ? { ...prev, error: event.message } : prev,
              );
              break;
            case "done":
              break;
          }
        }
      } catch (error) {
        if ((error as Error).name === "AbortError") {
          // Deliberate stop — the partial answer was saved server-side.
        } else {
          const message =
            error instanceof ApiError
              ? error.message
              : "Something went wrong while answering.";
          setStreaming((prev) => (prev ? { ...prev, error: message } : prev));
          // Leave the error on screen instead of swapping in server state.
          setIsStreaming(false);
          abortRef.current = null;
          return;
        }
      }

      // Refetch so the optimistic turn is replaced by the persisted messages
      // (with their real ids), then clear the local copy.
      await client.invalidateQueries({ queryKey: chatKey(chatId) });
      client.invalidateQueries({ queryKey: chatsKey });
      setStreaming(null);
      setIsStreaming(false);
      abortRef.current = null;
    },
    [chatId, client, isStreaming],
  );

  const dismissError = useCallback(() => setStreaming(null), []);

  return { send, stop, streaming, isStreaming, dismissError };
}

/** Merge persisted messages with the optimistic in-flight turn. */
export function withStreaming(
  messages: Message[],
  streaming: StreamingState | null,
): Message[] {
  if (!streaming) return messages;

  const now = new Date().toISOString();
  return [
    ...messages,
    {
      id: "__streaming_user__",
      role: "user",
      content: streaming.question,
      model: null,
      answer_mode: null,
      created_at: now,
      citations: [],
    },
    {
      id: "__streaming_assistant__",
      role: "assistant",
      content: streaming.answer,
      model: null,
      answer_mode: streaming.mode,
      created_at: now,
      citations: streaming.sources,
    },
  ];
}
