"use client";

import { Globe, Lock } from "lucide-react";

import { Tooltip } from "@/components/ui/Tooltip";
import type { AnswerMode } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useAppStore } from "@/store/useAppStore";

const OPTIONS: {
  mode: AnswerMode;
  label: string;
  icon: typeof Lock;
  hint: string;
}[] = [
  {
    mode: "strict",
    label: "Documents",
    icon: Lock,
    hint: "Answers come only from your PDFs, with citations. Declines if the files do not cover the question.",
  },
  {
    mode: "open",
    label: "Open",
    icon: Globe,
    hint: "May add outside knowledge alongside your PDFs. Outside claims are marked clearly.",
  },
];

export function ModeSwitch({ disabled }: { disabled?: boolean }) {
  const { answerMode, setAnswerMode } = useAppStore();

  return (
    <div
      role="radiogroup"
      aria-label="Answer mode"
      className={cn(
        "flex items-center gap-0.5 rounded-md border border-border-base bg-bg-subtle p-0.5",
        disabled && "pointer-events-none opacity-50",
      )}
    >
      {OPTIONS.map(({ mode, label, icon: Icon, hint }) => {
        const active = answerMode === mode;
        return (
          <Tooltip key={mode} content={hint}>
            <button
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => setAnswerMode(mode)}
              className={cn(
                "flex cursor-pointer items-center gap-1 rounded-[4px] px-2 py-1",
                "text-[11.5px] font-medium transition-colors duration-150",
                active
                  ? "bg-surface text-text-base shadow-2xs"
                  : "text-text-faint hover:text-text-muted",
              )}
            >
              <Icon className="h-3 w-3" />
              <span>{label}</span>
            </button>
          </Tooltip>
        );
      })}
    </div>
  );
}
