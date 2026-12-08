"use client";

import { AlertTriangle, Loader2 } from "lucide-react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Document, Page, pdfjs } from "react-pdf";

import { HighlightOverlay } from "./HighlightOverlay";
import { documentFileUrl } from "@/lib/api";
import type { Citation } from "@/lib/types";
import { cn } from "@/lib/utils";

// Served from public/, copied out of node_modules at install time so the worker
// can never mismatch the pdfjs-dist that react-pdf was built against.
pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";

/** Pages this far from the viewport stay mounted; the rest are placeholders. */
const RENDER_WINDOW = 2;

export function PdfDocumentView({
  documentId,
  citation,
  nonce,
  zoom,
  onPageCountChange,
  onCurrentPageChange,
  scrollRef,
}: {
  documentId: string;
  citation: Citation | null;
  nonce: number;
  zoom: number;
  onPageCountChange: (count: number) => void;
  onCurrentPageChange: (page: number) => void;
  scrollRef: React.RefObject<HTMLDivElement | null>;
}) {
  const [pageCount, setPageCount] = useState(0);
  const [aspect, setAspect] = useState(0.7727); // width / height, A4 default
  const [error, setError] = useState<string | null>(null);
  const [containerWidth, setContainerWidth] = useState(0);
  const [visible, setVisible] = useState<Set<number>>(new Set([0]));

  const pageRefs = useRef<(HTMLDivElement | null)[]>([]);
  const innerRef = useRef<HTMLDivElement>(null);

  const fileUrl = useMemo(() => documentFileUrl(documentId), [documentId]);

  // Track the available width so pages scale with the resizable pane.
  //
  // The initial measurement is taken synchronously rather than waiting for the
  // observer: ResizeObserver only delivers its callback at the end of a painted
  // frame, so a pane that has not composited yet (background tab, hidden panel)
  // would leave every page stuck at the minimum fallback width.
  useLayoutEffect(() => {
    const element = innerRef.current;
    if (!element) return;

    const measure = (width: number) => {
      if (width > 0) setContainerWidth(width);
    };

    measure(element.getBoundingClientRect().width);

    const observer = new ResizeObserver(([entry]) =>
      measure(entry.contentRect.width),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const pageWidth = Math.max(160, (containerWidth - 32) * zoom);
  const pageHeight = pageWidth / aspect;

  const onLoadSuccess = useCallback(
    async (pdf: PDFDocumentProxy) => {
      setPageCount(pdf.numPages);
      onPageCountChange(pdf.numPages);
      setError(null);

      // Page 1's aspect ratio sizes the placeholders for unrendered pages. It
      // is assumed uniform — true for almost every document, and a mixed-size
      // PDF only means slightly imprecise scroll offsets, never a wrong render.
      try {
        const viewport = (await pdf.getPage(1)).getViewport({ scale: 1 });
        if (viewport.width && viewport.height) {
          setAspect(viewport.width / viewport.height);
        }
      } catch {
        /* keep the default aspect */
      }
    },
    [onPageCountChange],
  );

  // Mount only the pages near the viewport — a 300-page book would otherwise
  // try to rasterise every page at once.
  const recomputeVisible = useCallback(() => {
    const scroller = scrollRef.current;
    if (!scroller || !pageCount) return;

    const scrollTop = scroller.scrollTop;
    const viewportHeight = scroller.clientHeight;
    const slotHeight = pageHeight + 16;

    const first = Math.floor(scrollTop / slotHeight);
    const last = Math.ceil((scrollTop + viewportHeight) / slotHeight);

    const next = new Set<number>();
    for (
      let index = Math.max(0, first - RENDER_WINDOW);
      index <= Math.min(pageCount - 1, last + RENDER_WINDOW);
      index += 1
    ) {
      next.add(index);
    }
    setVisible(next);

    const centre = Math.round((scrollTop + viewportHeight / 2) / slotHeight);
    onCurrentPageChange(Math.min(Math.max(centre, 0), pageCount - 1));
  }, [onCurrentPageChange, pageCount, pageHeight, scrollRef]);

  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    recomputeVisible();
    scroller.addEventListener("scroll", recomputeVisible, { passive: true });
    return () => scroller.removeEventListener("scroll", recomputeVisible);
  }, [recomputeVisible, scrollRef]);

  // Jump to the cited page whenever a citation is clicked.
  useEffect(() => {
    if (!citation || !pageCount) return;
    const target = pageRefs.current[citation.page];
    const scroller = scrollRef.current;
    if (!target || !scroller) return;

    // Nudge the page slightly below the top edge so it doesn't sit flush.
    const top = target.offsetTop - 12;
    scroller.scrollTo({
      top,
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "auto"
        : "smooth",
    });
  }, [citation, nonce, pageCount, scrollRef]);

  return (
    <div ref={innerRef} className="w-full px-4 py-4">
      <Document
        file={fileUrl}
        onLoadSuccess={onLoadSuccess}
        onLoadError={(loadError) =>
          setError(
            loadError.message.includes("Failed to fetch")
              ? "Could not load the PDF. Is the backend running?"
              : `Could not open this PDF: ${loadError.message}`,
          )
        }
        loading={
          <div className="flex h-64 items-center justify-center gap-2 text-text-faint">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span className="text-[13px]">Loading document…</span>
          </div>
        }
        error={
          <div className="flex h-64 flex-col items-center justify-center gap-2 px-6 text-center">
            <AlertTriangle className="h-5 w-5 text-danger" />
            <p className="text-[13px] text-danger">
              {error ?? "Could not open this PDF."}
            </p>
          </div>
        }
        className="flex flex-col items-center gap-4"
      >
        {Array.from({ length: pageCount }, (_, index) => {
          const isCited = citation?.page === index;
          const shouldRender = visible.has(index);

          return (
            <div
              key={index}
              ref={(element) => {
                pageRefs.current[index] = element;
              }}
              className="relative"
              style={{ width: pageWidth, minHeight: pageHeight }}
            >
              <div
                className={cn(
                  "pdf-page-wrapper overflow-hidden rounded-md bg-white shadow-md",
                  "ring-offset-2 ring-offset-[var(--bg)] transition-shadow duration-300",
                  isCited && "ring-2 ring-accent",
                )}
                style={{ width: pageWidth, minHeight: pageHeight }}
              >
                {shouldRender ? (
                  <Page
                    pageNumber={index + 1}
                    width={pageWidth}
                    renderTextLayer={false}
                    renderAnnotationLayer={false}
                    loading={
                      <div
                        className="skeleton"
                        style={{ width: pageWidth, height: pageHeight }}
                      />
                    }
                  />
                ) : (
                  <div
                    className="skeleton"
                    style={{ width: pageWidth, height: pageHeight }}
                  />
                )}

                {isCited && citation && (
                  <HighlightOverlay
                    rects={citation.rects}
                    width={pageWidth}
                    height={pageHeight}
                    nonce={nonce}
                  />
                )}
              </div>

              <span
                className="pointer-events-none absolute -bottom-0.5 left-1/2 -translate-x-1/2
                  translate-y-full pt-1 text-[10px] tabular-nums text-text-faint"
              >
                {index + 1}
              </span>
            </div>
          );
        })}
      </Document>
    </div>
  );
}
