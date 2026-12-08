"use client";

import { useQuery } from "@tanstack/react-query";
import { ExternalLink, FileQuestion, Minus, Plus, X } from "lucide-react";
import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";

import { Tooltip } from "@/components/ui/Tooltip";
import { documentFileUrl, listDocuments } from "@/lib/api";
import { cn, stripExtension, truncate } from "@/lib/utils";
import { useAppStore } from "@/store/useAppStore";

const PdfDocumentView = dynamic(
  () => import("./PdfDocumentView").then((module) => module.PdfDocumentView),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-full items-center justify-center">
        <div className="skeleton h-[70%] w-[75%] rounded-md" />
      </div>
    ),
  },
);

const ZOOM_STEP = 0.15;
const ZOOM_MIN = 0.5;
const ZOOM_MAX = 2.5;

export function PdfViewer() {
  const { activeCitation, citationNonce, closeViewer } = useAppStore();
  const { data: documents } = useQuery({
    queryKey: ["documents"],
    queryFn: listDocuments,
  });

  const [zoom, setZoom] = useState(1);
  const [pageCount, setPageCount] = useState(0);
  const [currentPage, setCurrentPage] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);

  const documentId = activeCitation?.document_id ?? null;
  const meta = documents?.find((item) => item.id === documentId);

  useEffect(() => {
    setZoom(1);
    setPageCount(0);
    setCurrentPage(0);
  }, [documentId]);

  if (!documentId) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 bg-bg-subtle px-8 text-center">
        <FileQuestion className="h-7 w-7 text-text-faint" />
        <p className="text-[13px] text-text-muted">
          Select a citation marker to inspect the source page.
        </p>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col bg-bg-subtle">
      {/* ---- Toolbar ---- */}
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-border-base px-3.5">
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-semibold text-text-base">
            {meta ? stripExtension(meta.filename) : "Document"}
          </p>
          <p className="text-[11px] text-text-faint tabular-nums">
            {pageCount
              ? `Page ${currentPage + 1} of ${pageCount}`
              : "Loading…"}
          </p>
        </div>

        <div className="flex items-center gap-0.5 rounded-md border border-border-base bg-surface p-0.5">
          <Tooltip content="Zoom out">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(ZOOM_MIN, z - ZOOM_STEP))}
              disabled={zoom <= ZOOM_MIN}
              aria-label="Zoom out"
              className="grid h-6 w-6 cursor-pointer place-items-center rounded-[4px] text-text-muted
                transition-colors hover:bg-bg-subtle hover:text-text-base
                disabled:cursor-not-allowed disabled:opacity-35"
            >
              <Minus className="h-3 w-3" />
            </button>
          </Tooltip>
          <button
            type="button"
            onClick={() => setZoom(1)}
            className="min-w-[2.5rem] cursor-pointer px-1 text-[11px] tabular-nums text-text-muted
              transition-colors hover:text-text-base"
          >
            {Math.round(zoom * 100)}%
          </button>
          <Tooltip content="Zoom in">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(ZOOM_MAX, z + ZOOM_STEP))}
              disabled={zoom >= ZOOM_MAX}
              aria-label="Zoom in"
              className="grid h-6 w-6 cursor-pointer place-items-center rounded-[4px] text-text-muted
                transition-colors hover:bg-bg-subtle hover:text-text-base
                disabled:cursor-not-allowed disabled:opacity-35"
            >
              <Plus className="h-3 w-3" />
            </button>
          </Tooltip>
        </div>

        <Tooltip content="Open in new tab">
          <a
            href={documentFileUrl(documentId)}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Open PDF in a new tab"
            className="grid h-8 w-8 place-items-center rounded-md text-text-muted
              transition-colors hover:bg-surface hover:text-text-base"
          >
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </Tooltip>

        <Tooltip content="Close">
          <button
            type="button"
            onClick={closeViewer}
            aria-label="Close document viewer"
            className="grid h-8 w-8 cursor-pointer place-items-center rounded-md text-text-muted
              transition-colors hover:bg-surface hover:text-text-base"
          >
            <X className="h-4 w-4" />
          </button>
        </Tooltip>
      </header>

      {/* ---- Cited passage ---- */}
      {activeCitation && activeCitation.chunk_index >= 0 && (
        <div className="border-b border-border-base bg-surface px-3.5 py-2.5">
          <div className="flex gap-2.5">
            <span
              className={cn(
                "mt-px grid h-[18px] w-[18px] shrink-0 place-items-center rounded-[4px]",
                "bg-accent text-[10px] font-semibold text-accent-contrast tabular-nums",
              )}
              style={{ animation: "citation-pulse 0.9s ease-out 1" }}
            >
              {activeCitation.number}
            </span>
            <p className="text-[12px] leading-relaxed text-text-muted">
              <span className="font-semibold text-text-base">
                Page {activeCitation.page + 1}:
              </span>{" "}
              {truncate(activeCitation.text, 260)}
            </p>
          </div>
        </div>
      )}

      {/* ---- Pages ---- */}
      <div ref={scrollRef} className="scrollbar-slim min-h-0 flex-1 overflow-y-auto">
        <PdfDocumentView
          key={documentId}
          documentId={documentId}
          citation={activeCitation}
          nonce={citationNonce}
          zoom={zoom}
          onPageCountChange={setPageCount}
          onCurrentPageChange={setCurrentPage}
          scrollRef={scrollRef}
        />
      </div>
    </div>
  );
}
