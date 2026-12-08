"use client";

import { Tooltip } from "@/components/ui/Tooltip";
import type { Citation } from "@/lib/types";
import { cn, stripExtension, truncate } from "@/lib/utils";
import { useAppStore } from "@/store/useAppStore";

/**
 * Inline `[n]` citation marker.
 * Clicking opens the PDF sheet on the cited page and paints the highlight.
 */
export function CitationBadge({ citation }: { citation: Citation }) {
  const { openCitation, activeCitation } = useAppStore();

  const isActive =
    activeCitation?.document_id === citation.document_id &&
    activeCitation?.chunk_index === citation.chunk_index;

  return (
    <Tooltip
      content={
        <span className="block space-y-1">
          <span className="block text-[11px] font-semibold text-accent">
            {stripExtension(citation.filename)} (page {citation.page + 1})
          </span>
          <span className="block text-text-muted">
            {truncate(citation.text, 190)}
          </span>
          <span className="block pt-0.5 text-[10px] text-text-faint">
            Click to highlight in PDF
          </span>
        </span>
      }
    >
      <button
        type="button"
        onClick={() => openCitation(citation)}
        aria-label={`Source ${citation.number}: ${citation.filename}, page ${citation.page + 1}`}
        className={cn(
          "mx-[1px] inline-flex h-[17px] min-w-[17px] cursor-pointer items-center justify-center",
          "rounded-[4px] px-1 align-[1px] text-[10px] font-semibold tabular-nums",
          "transition-colors duration-150",
          isActive
            ? "bg-accent text-accent-contrast"
            : "bg-accent-soft text-accent hover:bg-accent hover:text-accent-contrast",
        )}
      >
        {citation.number}
      </button>
    </Tooltip>
  );
}
