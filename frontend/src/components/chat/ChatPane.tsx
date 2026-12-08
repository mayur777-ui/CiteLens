"use client";

import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, KeyRound, PanelLeftOpen, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Composer } from "./Composer";
import { EmptyState } from "./EmptyState";
import { MessageBubble } from "./MessageBubble";
import { Tooltip } from "@/components/ui/Tooltip";
import { useChat, useCreateChat } from "@/hooks/useChats";
import { useChatStream, withStreaming } from "@/hooks/useChatStream";
import { useDocuments } from "@/hooks/useDocuments";
import { getHealth } from "@/lib/api";
import { stripExtension } from "@/lib/utils";
import { useAppStore } from "@/store/useAppStore";

export function ChatPane({
  chatId,
  onChatCreated,
}: {
  chatId: string | null;
  onChatCreated: (id: string) => void;
}) {
  const { sidebarOpen, setSidebarOpen, selectedDocumentIds, model, answerMode } =
    useAppStore();

  const { data: chat, isLoading } = useChat(chatId);
  const { data: documents } = useDocuments();
  const { data: health, isError: healthFailed } = useQuery({
    queryKey: ["health"],
    queryFn: getHealth,
    staleTime: 30_000,
    retry: 2,
  });

  const createChat = useCreateChat();
  const { send, stop, streaming, isStreaming, dismissError } =
    useChatStream(chatId);

  const scrollRef = useRef<HTMLDivElement>(null);
  const pinnedToBottom = useRef(true);

  const messages = useMemo(
    () => withStreaming(chat?.messages ?? [], streaming),
    [chat?.messages, streaming],
  );

  useEffect(() => {
    const element = scrollRef.current;
    if (!element || !pinnedToBottom.current) return;
    element.scrollTop = element.scrollHeight;
  }, [messages, streaming?.answer]);

  const handleScroll = useCallback(() => {
    const element = scrollRef.current;
    if (!element) return;
    const distance =
      element.scrollHeight - element.scrollTop - element.clientHeight;
    pinnedToBottom.current = distance < 120;
  }, []);

  const readyDocuments = documents?.filter((d) => d.status === "ready") ?? [];
  const hasDocuments = readyDocuments.length > 0;

  const scopeLabel = useMemo(() => {
    if (!selectedDocumentIds.length) {
      return hasDocuments ? `All ${readyDocuments.length} documents` : undefined;
    }
    if (selectedDocumentIds.length === 1) {
      const match = readyDocuments.find((d) => d.id === selectedDocumentIds[0]);
      return match ? stripExtension(match.filename) : "1 document";
    }
    return `${selectedDocumentIds.length} documents`;
  }, [selectedDocumentIds, readyDocuments, hasDocuments]);

  const [pendingQuestion, setPendingQuestion] = useState<string | null>(null);

  const handleSend = useCallback(
    async (question: string) => {
      pinnedToBottom.current = true;

      if (!chatId) {
        const created = await createChat.mutateAsync(selectedDocumentIds);
        onChatCreated(created.id);
        setPendingQuestion(question);
        return;
      }

      void send(question, {
        documentIds: selectedDocumentIds,
        model,
        mode: answerMode,
      });
    },
    [answerMode, chatId, createChat, model, onChatCreated, selectedDocumentIds, send],
  );

  useEffect(() => {
    if (!chatId || !pendingQuestion || isStreaming) return;
    const question = pendingQuestion;
    setPendingQuestion(null);
    void send(question, {
      documentIds: selectedDocumentIds,
      model,
      mode: answerMode,
    });
  }, [answerMode, chatId, pendingQuestion, isStreaming, send, selectedDocumentIds, model]);

  const keyMissing = Boolean(health && !health.groq_key_configured);
  const backendDown = healthFailed;

  return (
    <div className="flex h-full flex-col bg-bg">
      {/* ---- Header ---- */}
      <header className="flex h-14 shrink-0 items-center gap-2.5 border-b border-border-base px-4">
        {!sidebarOpen && (
          <Tooltip content="Show sidebar">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="Show sidebar"
              className="grid h-8 w-8 cursor-pointer place-items-center rounded-md text-text-muted
                transition-colors hover:bg-surface hover:text-text-base"
            >
              <PanelLeftOpen className="h-4 w-4" />
            </button>
          </Tooltip>
        )}

        <div className="min-w-0 flex-1">
          <h1 className="truncate text-[14px] font-semibold text-text-base">
            {chat?.title ?? "New chat"}
          </h1>
          {scopeLabel && (
            <p className="truncate text-[11px] text-text-faint">
              Searching {scopeLabel}
            </p>
          )}
        </div>
      </header>

      {/* ---- Setup banners ---- */}
      {keyMissing && (
        <Banner
          icon={<KeyRound className="h-3.5 w-3.5" />}
          tone="warning"
          message={
            <>
              Add <code className="rounded bg-black/10 px-1 py-0.5 text-[11px]">GROQ_API_KEY</code>{" "}
              to <code className="text-[11px]">backend/.env</code> and restart the server.
            </>
          }
        />
      )}
      {backendDown && (
        <Banner
          icon={<AlertTriangle className="h-3.5 w-3.5" />}
          tone="danger"
          message="Backend unreachable. Start uvicorn on port 8000."
        />
      )}

      {/* ---- Messages ---- */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="scrollbar-slim min-h-0 flex-1 overflow-y-auto"
      >
        {isLoading && chatId ? (
          <div className="mx-auto w-full max-w-[68ch] space-y-4 px-5 py-6">
            {[0, 1].map((index) => (
              <div key={index} className="skeleton h-20 rounded-md" />
            ))}
          </div>
        ) : !messages.length ? (
          <EmptyState
            hasDocuments={hasDocuments}
            onPickPrompt={(prompt) => void handleSend(prompt)}
          />
        ) : (
          <div className="mx-auto w-full max-w-[68ch] space-y-6 px-5 py-7">
            {messages.map((message, index) => (
              <MessageBubble
                key={message.id}
                message={message}
                isStreaming={
                  isStreaming &&
                  index === messages.length - 1 &&
                  message.role === "assistant"
                }
              />
            ))}

            {streaming?.error && (
              <div
                className="flex items-start gap-2 rounded-md border border-danger/30
                  bg-danger/10 px-3 py-2.5 text-[13px] text-danger"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span className="flex-1">{streaming.error}</span>
                <button
                  type="button"
                  onClick={dismissError}
                  aria-label="Dismiss error"
                  className="cursor-pointer rounded p-0.5 transition-colors hover:bg-danger/15"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* ---- Composer ---- */}
      <Composer
        onSend={handleSend}
        onStop={stop}
        isStreaming={isStreaming}
        disabled={Boolean(keyMissing) || backendDown}
        scopeLabel={scopeLabel}
        placeholder={
          hasDocuments
            ? "Ask a question about your PDFs…"
            : "Upload a PDF in the sidebar to begin…"
        }
      />
    </div>
  );
}

function Banner({
  icon,
  message,
  tone,
}: {
  icon: React.ReactNode;
  message: React.ReactNode;
  tone: "warning" | "danger";
}) {
  return (
    <div
      className={
        tone === "warning"
          ? "flex items-start gap-2 border-b border-warning/25 bg-warning/10 px-4 py-2 text-[12px] text-warning"
          : "flex items-start gap-2 border-b border-danger/25 bg-danger/10 px-4 py-2 text-[12px] text-danger"
      }
    >
      <span className="mt-px shrink-0">{icon}</span>
      <span className="leading-relaxed">{message}</span>
    </div>
  );
}
