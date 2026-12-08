"use client";

import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { useQuery } from "@tanstack/react-query";
import { Check, ChevronDown, Cpu } from "lucide-react";

import { getHealth } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useAppStore } from "@/store/useAppStore";

const DESCRIPTIONS: Record<string, string> = {
  "llama-3.3-70b-versatile": "Balanced quality and speed",
  "openai/gpt-oss-120b": "Strongest reasoning",
  "llama-3.1-8b-instant": "Fastest responses",
};

const SHORT_NAMES: Record<string, string> = {
  "llama-3.3-70b-versatile": "Llama 3.3 70B",
  "openai/gpt-oss-120b": "GPT-OSS 120B",
  "llama-3.1-8b-instant": "Llama 3.1 8B",
};

export function ModelPicker({ disabled }: { disabled?: boolean }) {
  const { model, setModel } = useAppStore();
  const { data: health } = useQuery({
    queryKey: ["health"],
    queryFn: getHealth,
    staleTime: 60_000,
  });

  const models = health?.available_models ?? [model];

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild disabled={disabled}>
        <button
          type="button"
          className={cn(
            "flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-[11.5px] font-medium",
            "text-text-muted transition-colors hover:bg-bg-subtle hover:text-text-base",
            "disabled:cursor-not-allowed disabled:opacity-50",
          )}
        >
          <Cpu className="h-3 w-3" />
          {SHORT_NAMES[model] ?? model}
          <ChevronDown className="h-3 w-3 opacity-60" />
        </button>
      </DropdownMenu.Trigger>

      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="start"
          sideOffset={8}
          className="z-50 w-60 overflow-hidden rounded-md border border-border-strong
            bg-surface p-1 shadow-xl shadow-black/20"
        >
          {models.map((option) => (
            <DropdownMenu.Item
              key={option}
              onSelect={() => setModel(option)}
              className="flex cursor-pointer items-start gap-2 rounded-[4px] px-2 py-1.5 outline-none
                transition-colors data-[highlighted]:bg-bg-subtle"
            >
              <span className="mt-0.5 w-3.5 shrink-0">
                {option === model && (
                  <Check className="h-3.5 w-3.5 text-accent" strokeWidth={2.8} />
                )}
              </span>
              <span className="min-w-0">
                <span className="block text-[12.5px] font-medium text-text-base">
                  {SHORT_NAMES[option] ?? option}
                </span>
                <span className="block text-[11px] text-text-faint">
                  {DESCRIPTIONS[option] ?? option}
                </span>
              </span>
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
