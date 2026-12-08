"use client";

import { useQuery } from "@tanstack/react-query";
import {
  Library,
  MessagesSquare,
  Moon,
  PanelLeftClose,
  Plus,
  Sun,
  Trash2,
  X,
} from "lucide-react";
import { useState } from "react";

import { DocumentList } from "@/components/documents/DocumentList";
import { UploadDropzone } from "@/components/documents/UploadDropzone";
import { Button } from "@/components/ui/Button";
import { Tooltip } from "@/components/ui/Tooltip";
import { useChats, useCreateChat, useDeleteChat } from "@/hooks/useChats";
import { useDocuments } from "@/hooks/useDocuments";
import { getHealth } from "@/lib/api";
import { cn, formatRelativeTime } from "@/lib/utils";
import { useAppStore } from "@/store/useAppStore";

type Tab = "library" | "chats";

export function Sidebar({
  activeChatId,
  onSelectChat,
}: {
  activeChatId: string | null;
  onSelectChat: (id: string | null) => void;
}) {
  const [tab, setTab] = useState<Tab>("library");
  const {
    theme,
    toggleTheme,
    setSidebarOpen,
    selectedDocumentIds,
    setSelectedDocuments,
  } = useAppStore();

  const { data: documents } = useDocuments();
  const { data: chats } = useChats();
  const { data: health, isError: healthError } = useQuery({
    queryKey: ["health"],
    queryFn: getHealth,
    staleTime: 30_000,
    retry: 2,
  });

  const createChat = useCreateChat();
  const deleteChat = useDeleteChat();

  const totalDocs = documents?.length ?? 0;
  const totalChats = chats?.length ?? 0;

  const startNewChat = async () => {
    const chat = await createChat.mutateAsync(selectedDocumentIds);
    onSelectChat(chat.id);
    setTab("chats");
  };

  return (
    <aside
      aria-label="Workspace sidebar"
      className="flex h-full flex-col bg-bg-subtle"
    >
      {/* ---- Header ---- */}
      <header className="flex h-14 shrink-0 items-center gap-2.5 border-b border-border-base px-3.5">
        <div className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-accent text-accent-contrast">
          <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden="true">
            <path
              d="M6.5 3.5h7l4.5 4.5v12a1.5 1.5 0 0 1-1.5 1.5h-10A1.5 1.5 0 0 1 5 20V5a1.5 1.5 0 0 1 1.5-1.5Z"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinejoin="round"
            />
            <circle
              cx="11.5"
              cy="13.5"
              r="2.6"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
            />
            <path
              d="M13.5 15.5 15.6 17.6"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
            />
          </svg>
        </div>

        <span className="flex-1 truncate text-[15px] font-semibold tracking-tight text-text-base">
          CiteLens
        </span>

        <Tooltip content={theme === "dark" ? "Light theme" : "Dark theme"}>
          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Toggle colour theme"
            className="grid h-7 w-7 cursor-pointer place-items-center rounded-md
              text-text-muted transition-colors duration-150
              hover:bg-surface hover:text-text-base"
          >
            {theme === "dark" ? (
              <Sun className="h-4 w-4" />
            ) : (
              <Moon className="h-4 w-4" />
            )}
          </button>
        </Tooltip>

        <Tooltip content="Hide sidebar">
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            aria-label="Hide sidebar"
            className="grid h-7 w-7 cursor-pointer place-items-center rounded-md
              text-text-muted transition-colors duration-150
              hover:bg-surface hover:text-text-base"
          >
            <PanelLeftClose className="h-4 w-4" />
          </button>
        </Tooltip>
      </header>

      {/* ---- New chat ---- */}
      <div className="px-3 pt-3 pb-2.5">
        <Button
          variant="primary"
          size="sm"
          className="h-8 w-full rounded-md"
          onClick={startNewChat}
          disabled={createChat.isPending}
        >
          <Plus className="h-3.5 w-3.5" />
          New chat
        </Button>
      </div>

      {/* ---- Tabs ---- */}
      <div className="mx-3 mb-2 grid grid-cols-2 gap-1 rounded-md border border-border-base bg-surface p-0.5">
        {(
          [
            ["library", "Library", Library, totalDocs],
            ["chats", "Chats", MessagesSquare, totalChats],
          ] as const
        ).map(([value, label, Icon, count]) => {
          const active = tab === value;
          return (
            <button
              key={value}
              type="button"
              onClick={() => setTab(value)}
              className={cn(
                "flex cursor-pointer items-center justify-center gap-1.5 rounded-[5px] py-1.5",
                "text-[12px] font-medium transition-colors duration-150",
                active
                  ? "bg-surface-raised text-text-base shadow-2xs"
                  : "text-text-faint hover:text-text-muted",
              )}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{label}</span>
              {count > 0 && (
                <span className="text-[11px] tabular-nums text-text-faint">
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* ---- Panel body ---- */}
      <div className="scrollbar-slim min-h-0 flex-1 overflow-y-auto pb-3">
        {tab === "library" ? (
          <>
            <UploadDropzone />

            {selectedDocumentIds.length > 0 && (
              <div className="flex items-center justify-between px-3.5 pb-2">
                <p className="text-[11px] font-medium text-accent">
                  {selectedDocumentIds.length} selected for search
                </p>
                <button
                  type="button"
                  onClick={() => setSelectedDocuments([])}
                  aria-label="Clear selected documents"
                  className="inline-flex cursor-pointer items-center gap-0.5 rounded px-1.5 py-0.5
                    text-[11px] text-text-muted transition-colors
                    hover:bg-surface hover:text-text-base"
                >
                  <X className="h-3 w-3" />
                  Clear
                </button>
              </div>
            )}

            <DocumentList />
          </>
        ) : !chats?.length ? (
          <p className="px-4 pt-1 text-[12px] leading-relaxed text-text-faint">
            No conversations yet. Start a new chat above.
          </p>
        ) : (
          <ul className="space-y-0.5 px-2">
            {chats.map((chat) => {
              const isActive = activeChatId === chat.id;
              return (
                <li key={chat.id}>
                  <div
                    className={cn(
                      "group flex items-center gap-2 rounded-md px-2.5 py-2 transition-colors duration-150",
                      isActive
                        ? "bg-accent-soft text-text-base"
                        : "hover:bg-surface",
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectChat(chat.id)}
                      className="min-w-0 flex-1 cursor-pointer text-left"
                    >
                      <p className="truncate text-[13px] font-medium leading-tight text-text-base">
                        {chat.title}
                      </p>
                      <p className="mt-0.5 text-[11px] text-text-faint">
                        {formatRelativeTime(chat.updated_at)}
                      </p>
                    </button>

                    <button
                      type="button"
                      aria-label={`Delete ${chat.title}`}
                      onClick={() => {
                        deleteChat.mutate(chat.id);
                        if (activeChatId === chat.id) onSelectChat(null);
                      }}
                      className="grid h-6 w-6 shrink-0 cursor-pointer place-items-center rounded
                        text-text-muted opacity-0 transition-opacity duration-150
                        hover:bg-danger/10 hover:text-danger
                        group-hover:opacity-100 focus:opacity-100"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* ---- Quiet status line (only when warming or offline) ---- */}
      {(healthError || (health && !health.embeddings_ready)) && (
        <div className="flex items-center gap-2 border-t border-border-base px-3.5 py-2 text-[11px] text-text-muted">
          <span
            aria-hidden="true"
            className={cn(
              "h-1.5 w-1.5 shrink-0 rounded-full",
              healthError ? "bg-danger" : "bg-warning animate-pulse",
            )}
          />
          <span className="truncate">
            {healthError ? "Backend offline" : "Warming local index…"}
          </span>
        </div>
      )}
    </aside>
  );
}
