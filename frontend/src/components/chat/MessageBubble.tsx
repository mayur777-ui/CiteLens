"use client";

import { motion } from "framer-motion";
import { Check, Copy, Globe } from "lucide-react";
import { useState } from "react";

import { MarkdownAnswer } from "./MarkdownAnswer";
import { SourceList } from "./SourceList";
import { Tooltip } from "@/components/ui/Tooltip";
import type { Message } from "@/lib/types";
import { cn } from "@/lib/utils";

export function MessageBubble({
  message,
  isStreaming = false,
}: {
  message: Message;
  isStreaming?: boolean;
}) {
  const isUser = message.role === "user";

  return (
    <div className={cn("flex w-full", isUser ? "justify-end" : "justify-start")}>
      {isUser ? (
        <div
          className="max-w-[85%] rounded-xl rounded-br-sm border border-border-base
            bg-surface px-3.5 py-2.5 text-[14.5px] leading-relaxed text-text-base shadow-2xs"
        >
          <p className="whitespace-pre-wrap break-words">{message.content}</p>
        </div>
      ) : (
        <AssistantMessage message={message} isStreaming={isStreaming} />
      )}
    </div>
  );
}

function AssistantMessage({
  message,
  isStreaming,
}: {
  message: Message;
  isStreaming: boolean;
}) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      /* clipboard blocked */
    }
  };

  if (isStreaming && !message.content) {
    return (
      <div className="flex items-center gap-2 py-1.5 text-text-faint">
        <span className="flex gap-1">
          {[0, 1, 2].map((index) => (
            <motion.span
              key={index}
              className="h-1.5 w-1.5 rounded-full bg-accent"
              animate={{ opacity: [0.25, 1, 0.25] }}
              transition={{
                duration: 1.1,
                repeat: Infinity,
                delay: index * 0.16,
                ease: "easeInOut",
              }}
            />
          ))}
        </span>
        <span className="text-[12px]">
          {message.citations.length
            ? `Reading ${message.citations.length} sources…`
            : "Searching your documents…"}
        </span>
      </div>
    );
  }

  return (
    <div className="group w-full max-w-full">
      {message.answer_mode === "open" && (
        <div
          className="mb-2 inline-flex items-center gap-1.5 rounded-md border border-warning/30
            bg-warning/10 px-2 py-0.5 text-[11px] font-medium text-warning"
        >
          <Globe className="h-3 w-3" />
          Open mode: may include outside knowledge
        </div>
      )}

      <div className={cn(isStreaming && "streaming-caret")}>
        <MarkdownAnswer
          content={message.content}
          citations={message.citations}
        />
      </div>

      {!isStreaming && (
        <>
          <SourceList citations={message.citations} />

          <div className="mt-1.5 flex items-center gap-2 opacity-0 transition-opacity duration-150 group-hover:opacity-100 focus-within:opacity-100">
            <Tooltip content={copied ? "Copied" : "Copy answer"}>
              <button
                type="button"
                onClick={copy}
                aria-label="Copy answer"
                className="grid h-6 w-6 cursor-pointer place-items-center rounded text-text-faint
                  transition-colors hover:bg-surface hover:text-text-base"
              >
                {copied ? (
                  <Check className="h-3.5 w-3.5 text-success" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
              </button>
            </Tooltip>
            {message.model && (
              <span className="text-[11px] text-text-faint">{message.model}</span>
            )}
          </div>
        </>
      )}
    </div>
  );
}
