"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";

import type { AnswerMode, Citation } from "@/lib/types";

interface AppState {
  /* ---- Theme ---- */
  theme: "dark" | "light";
  toggleTheme: () => void;

  /* ---- Document selection ---- */
  selectedDocumentIds: string[];
  toggleDocument: (id: string) => void;
  setSelectedDocuments: (ids: string[]) => void;

  /* ---- Model ---- */
  model: string;
  setModel: (model: string) => void;

  /* ---- Answer mode ---- */
  /** "strict" keeps answers inside the documents; "open" also allows the
   *  model's own knowledge. Persisted, because it is a working preference. */
  answerMode: AnswerMode;
  setAnswerMode: (mode: AnswerMode) => void;

  /* ---- PDF viewer ---- */
  viewerOpen: boolean;
  /** The citation whose highlight the viewer is showing. */
  activeCitation: Citation | null;
  /** Bumped on every citation click so re-clicking the same one re-triggers. */
  citationNonce: number;
  openCitation: (citation: Citation) => void;
  openDocument: (documentId: string, page?: number) => void;
  closeViewer: () => void;

  /* ---- Sidebar ---- */
  sidebarOpen: boolean;
  setSidebarOpen: (open: boolean) => void;
}

export const useAppStore = create<AppState>()(
  persist(
    (set) => ({
      theme: "dark",
      toggleTheme: () =>
        set((state) => ({ theme: state.theme === "dark" ? "light" : "dark" })),

      selectedDocumentIds: [],
      toggleDocument: (id) =>
        set((state) => ({
          selectedDocumentIds: state.selectedDocumentIds.includes(id)
            ? state.selectedDocumentIds.filter((current) => current !== id)
            : [...state.selectedDocumentIds, id],
        })),
      setSelectedDocuments: (ids) => set({ selectedDocumentIds: ids }),

      model: "llama-3.3-70b-versatile",
      setModel: (model) => set({ model }),

      answerMode: "strict",
      setAnswerMode: (answerMode) => set({ answerMode }),

      viewerOpen: false,
      activeCitation: null,
      citationNonce: 0,
      openCitation: (citation) =>
        set((state) => ({
          viewerOpen: true,
          activeCitation: citation,
          citationNonce: state.citationNonce + 1,
        })),
      openDocument: (documentId, page = 0) =>
        set((state) => ({
          viewerOpen: true,
          // A synthetic citation with no rects: opens the page, highlights nothing.
          activeCitation: {
            number: 0,
            document_id: documentId,
            filename: "",
            page,
            chunk_index: -1,
            text: "",
            rects: [],
            score: 0,
          },
          citationNonce: state.citationNonce + 1,
        })),
      closeViewer: () => set({ viewerOpen: false }),

      sidebarOpen: true,
      setSidebarOpen: (open) => set({ sidebarOpen: open }),
    }),
    {
      name: "rag-pdf-chat",
      // Transient UI state must not be restored on reload.
      partialize: (state) => ({
        theme: state.theme,
        model: state.model,
        answerMode: state.answerMode,
        selectedDocumentIds: state.selectedDocumentIds,
        sidebarOpen: state.sidebarOpen,
      }),
    },
  ),
);
