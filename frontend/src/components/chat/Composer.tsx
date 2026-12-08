"use client";

import { ArrowUp, Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { ModelPicker } from "./ModelPicker";
import { ModeSwitch } from "./ModeSwitch";
import { cn } from "@/lib/utils";
import { useAppStore } from "@/store/useAppStore";

const MAX_HEIGHT = 200;

function CitationHint() {
  return (
    <span
      className="inline-flex h-[14px] min-w-[14px] items-center justify-center rounded-[3px]
        bg-accent-soft px-1 text-[9px] font-semibold text-accent"
    >
      1
    </span>
  );
}

export function Composer({
  onSend,
  onStop,
  isStreaming,
  disabled,
  placeholder = "Ask a question about your PDFs…",
  scopeLabel,
}: {
  onSend: (question: string) => void;
  onStop: () => void;
  isStreaming: boolean;
  disabled?: boolean;
  placeholder?: string;
  scopeLabel?: string;
}) {
  const [value, setValue] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const answerMode = useAppStore((state) => state.answerMode);

  useEffect(() => {
    const element = textareaRef.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight, MAX_HEIGHT)}px`;
  }, [value]);

  useEffect(() => {
    if (!isStreaming) textareaRef.current?.focus();
  }, [isStreaming]);

  const submit = () => {
    const question = value.trim();
    if (!question || isStreaming || disabled) return;
    onSend(question);
    setValue("");
  };

  const canSend = Boolean(value.trim()) && !isStreaming && !disabled;

  return (
    <div className="px-4 pb-4 pt-1">
      <div className="mx-auto w-full max-w-[68ch]">
        <div
          className={cn(
            "relative rounded-xl border bg-surface transition-colors duration-150",
            "border-border-base focus-within:border-accent",
            disabled && "opacity-60",
          )}
        >
          <textarea
            ref={textareaRef}
            value={value}
            disabled={disabled}
            onChange={(event) => setValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                submit();
              }
            }}
            rows={1}
            placeholder={placeholder}
            aria-label="Your question"
            className="scrollbar-slim block w-full resize-none bg-transparent px-4 pb-11 pt-3.5
              text-[14.5px] leading-relaxed text-text-base outline-none placeholder:text-text-faint
              disabled:cursor-not-allowed"
          />

          <div className="absolute inset-x-2 bottom-2 flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <ModelPicker disabled={isStreaming} />
              <ModeSwitch disabled={isStreaming} />
            </div>

            <div className="flex items-center gap-2">
              {scopeLabel && (
                <span className="hidden truncate text-[11px] text-text-faint sm:block">
                  {scopeLabel}
                </span>
              )}

              {isStreaming ? (
                <button
                  type="button"
                  onClick={onStop}
                  aria-label="Stop generating"
                  className="grid h-8 w-8 cursor-pointer place-items-center rounded-md bg-surface-raised
                    border border-border-strong text-text-base transition-colors hover:bg-bg-subtle"
                >
                  <Square className="h-3 w-3 fill-current" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={submit}
                  disabled={!canSend}
                  aria-label="Send question"
                  className={cn(
                    "grid h-8 w-8 place-items-center rounded-md transition-colors duration-150",
                    canSend
                      ? "cursor-pointer bg-accent text-accent-contrast hover:brightness-110"
                      : "cursor-not-allowed bg-bg-subtle text-text-faint",
                  )}
                >
                  <ArrowUp className="h-4 w-4" strokeWidth={2.2} />
                </button>
              )}
            </div>
          </div>
        </div>

        <p className="mt-1.5 text-[11px] text-text-faint">
          {answerMode === "strict" ? (
            <>
              Grounded in your documents. Click any <CitationHint /> to inspect the source.
            </>
          ) : (
            <>
              Open mode: outside knowledge allowed. Cited claims still link via <CitationHint />.
            </>
          )}
        </p>
      </div>
    </div>
  );
}
