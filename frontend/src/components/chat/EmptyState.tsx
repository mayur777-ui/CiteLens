"use client";

import { FileSearch, Upload } from "lucide-react";

const SUGGESTIONS = [
  "Summarise the key findings",
  "What methodology was used?",
  "List the main conclusions",
  "What limitations are stated?",
];

export function EmptyState({
  hasDocuments,
  onPickPrompt,
}: {
  hasDocuments: boolean;
  onPickPrompt: (prompt: string) => void;
}) {
  return (
    <div className="mx-auto flex h-full w-full max-w-[68ch] items-center px-5 py-10">
      <div className="w-full">
        <div
          className="mb-4 inline-flex h-10 w-10 items-center justify-center rounded-md
            border border-border-base bg-surface text-accent"
        >
          {hasDocuments ? (
            <FileSearch className="h-5 w-5" />
          ) : (
            <Upload className="h-5 w-5" />
          )}
        </div>

        <h2 className="font-serif text-2xl font-medium tracking-tight text-text-base sm:text-[28px]">
          {hasDocuments ? "Ask your library" : "Add a PDF to begin"}
        </h2>

        <p className="mt-2 max-w-[52ch] text-[14px] leading-relaxed text-text-muted">
          {hasDocuments
            ? "Every answer cites the passage it came from. Click any citation marker to open the page and highlight the supporting lines."
            : "Drop a PDF into the sidebar. Once indexed, you can ask questions and jump straight to the exact lines in the source document."}
        </p>

        {hasDocuments && (
          <div className="mt-6">
            <p className="mb-2.5 text-[12px] font-medium text-text-faint">
              Suggested questions
            </p>
            <div className="flex flex-wrap gap-2">
              {SUGGESTIONS.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  onClick={() => onPickPrompt(suggestion)}
                  className="cursor-pointer rounded-md border border-border-base bg-surface px-3 py-1.5
                    text-[12.5px] text-text-muted transition-colors duration-150
                    hover:border-accent/60 hover:text-text-base"
                >
                  {suggestion}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
