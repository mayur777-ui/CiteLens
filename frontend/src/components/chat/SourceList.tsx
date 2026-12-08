"use client";

import { AnimatePresence, motion } from "framer-motion";
import { ChevronDown, Quote } from "lucide-react";
import { useState } from "react";

import type { Citation } from "@/lib/types";
import { cn, stripExtension, truncate } from "@/lib/utils";
import { useAppStore } from "@/store/useAppStore";

/** Collapsible list of every source behind an answer, shown under the message. */
export function SourceList({ citations }: { citations: Citation[] }) {
  const [open, setOpen] = useState(false);
  const { openCitation, activeCitation } = useAppStore();

  if (!citations.length) return null;

  return (
    <div className="mt-3.5 border-t border-border-base pt-2.5">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="flex cursor-pointer items-center gap-1.5 text-[11.5px] font-medium text-text-muted
          transition-colors hover:text-text-base"
      >
        <ChevronDown
          className={cn(
            "h-3.5 w-3.5 transition-transform duration-150",
            !open && "-rotate-90",
          )}
        />
        {citations.length} {citations.length === 1 ? "source" : "sources"}
      </button>

      <AnimatePresence initial={false}>
        {open && (
          <motion.ul
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="overflow-hidden"
          >
            <div className="space-y-1.5 pt-2">
              {citations.map((citation) => {
                const isActive =
                  activeCitation?.document_id === citation.document_id &&
                  activeCitation?.chunk_index === citation.chunk_index;

                return (
                  <li key={`${citation.document_id}-${citation.chunk_index}`}>
                    <button
                      type="button"
                      onClick={() => openCitation(citation)}
                      className={cn(
                        "flex w-full cursor-pointer gap-2.5 rounded-md border p-2 text-left transition-colors duration-150",
                        isActive
                          ? "border-accent/50 bg-accent-soft"
                          : "border-border-base/80 bg-surface hover:border-border-strong",
                      )}
                    >
                      <span
                        className="mt-px grid h-[18px] w-[18px] shrink-0 place-items-center
                          rounded-[4px] bg-accent-soft text-[10px] font-semibold text-accent tabular-nums"
                      >
                        {citation.number}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-baseline justify-between gap-2">
                          <span className="truncate text-[12px] font-medium text-text-base">
                            {stripExtension(citation.filename)}
                          </span>
                          <span className="shrink-0 text-[11px] text-text-faint tabular-nums">
                            Page {citation.page + 1}
                          </span>
                        </span>
                        <span className="mt-0.5 flex gap-1.5 text-[11.5px] leading-snug text-text-muted">
                          <Quote className="mt-0.5 h-2.5 w-2.5 shrink-0 opacity-50" />
                          {truncate(citation.text, 150)}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </div>
          </motion.ul>
        )}
      </AnimatePresence>
    </div>
  );
}
