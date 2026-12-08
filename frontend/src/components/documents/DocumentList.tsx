"use client";

import {
  AlertTriangle,
  Check,
  Eye,
  FileText,
  RotateCw,
  Trash2,
} from "lucide-react";
import { useState } from "react";

import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Tooltip } from "@/components/ui/Tooltip";
import {
  useDeleteDocument,
  useDocuments,
  useReingestDocument,
} from "@/hooks/useDocuments";
import type { Document } from "@/lib/types";
import { STATUS_LABEL, cn, formatBytes, stripExtension } from "@/lib/utils";
import { useAppStore } from "@/store/useAppStore";

export function DocumentList() {
  const { data: documents, isLoading, error } = useDocuments();
  const { selectedDocumentIds, toggleDocument } = useAppStore();
  const [pendingDelete, setPendingDelete] = useState<Document | null>(null);
  const remove = useDeleteDocument();

  if (isLoading) {
    return (
      <div className="space-y-1.5 px-3">
        {[0, 1, 2].map((index) => (
          <div key={index} className="skeleton h-[50px] rounded-md" />
        ))}
      </div>
    );
  }

  if (error) {
    return (
      <p className="px-4 text-[12px] leading-relaxed text-danger">
        {(error as Error).message}
      </p>
    );
  }

  if (!documents?.length) {
    return (
      <p className="px-4 text-[12px] leading-relaxed text-text-faint">
        No PDFs yet. Upload a document above to start asking questions.
      </p>
    );
  }

  return (
    <>
      <ul className="space-y-0.5 px-2">
        {documents.map((document) => (
          <li key={document.id}>
            <DocumentRow
              document={document}
              selected={selectedDocumentIds.includes(document.id)}
              onToggle={() => toggleDocument(document.id)}
              onDelete={() => setPendingDelete(document)}
            />
          </li>
        ))}
      </ul>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        onOpenChange={(open) => !open && setPendingDelete(null)}
        title="Delete this document?"
        description={
          <>
            <span className="font-medium text-text-base">
              {pendingDelete?.filename}
            </span>{" "}
            and its search index will be removed. Existing chat answers keep
            their citations, but new questions will no longer search this file.
          </>
        }
        onConfirm={() => pendingDelete && remove.mutate(pendingDelete.id)}
      />
    </>
  );
}

function DocumentRow({
  document,
  selected,
  onToggle,
  onDelete,
}: {
  document: Document;
  selected: boolean;
  onToggle: () => void;
  onDelete: () => void;
}) {
  const openDocument = useAppStore((state) => state.openDocument);
  const reingest = useReingestDocument();

  const ready = document.status === "ready";
  const failed = document.status === "failed";
  const busy = !ready && !failed;

  return (
    <div
      className={cn(
        "group relative overflow-hidden rounded-md border px-2.5 py-2 transition-colors duration-150",
        selected && ready
          ? "border-accent/40 bg-accent-soft"
          : "border-transparent hover:bg-surface",
        failed && "border-danger/30 bg-danger/5",
      )}
    >
      {busy && (
        <div
          className="absolute inset-x-0 bottom-0 h-0.5 bg-accent transition-[width] duration-300"
          style={{ width: `${Math.max(document.progress, 0.04) * 100}%` }}
        />
      )}

      <div className="flex items-start gap-2.5">
        <button
          type="button"
          onClick={onToggle}
          disabled={!ready}
          aria-pressed={selected}
          aria-label={
            ready
              ? `${selected ? "Deselect" : "Select"} ${document.filename}`
              : `${document.filename} is not ready`
          }
          className={cn(
            "mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-[4px] border transition-colors duration-150",
            selected && ready
              ? "border-accent bg-accent text-accent-contrast"
              : "border-border-strong bg-surface",
            ready ? "cursor-pointer hover:border-accent" : "cursor-not-allowed opacity-40",
          )}
        >
          {selected && ready && <Check className="h-3 w-3" strokeWidth={3} />}
        </button>

        <button
          type="button"
          onClick={() => ready && openDocument(document.id, 0)}
          disabled={!ready}
          className={cn("min-w-0 flex-1 text-left", ready && "cursor-pointer")}
        >
          <p className="truncate text-[13px] font-medium leading-tight text-text-base">
            {stripExtension(document.filename)}
          </p>
          <p className="mt-0.5 flex items-center gap-2 text-[11px] text-text-faint tabular-nums">
            {failed ? (
              <span className="flex items-center gap-1 text-danger">
                <AlertTriangle className="h-3 w-3 shrink-0" />
                {document.error ?? "Failed"}
              </span>
            ) : busy ? (
              <span className="text-accent">
                {STATUS_LABEL[document.status]} ({Math.round(document.progress * 100)}%)
              </span>
            ) : (
              <>
                <span className="inline-flex items-center gap-1">
                  <FileText className="h-3 w-3" />
                  {document.page_count}p
                </span>
                <span>{formatBytes(document.size_bytes)}</span>
              </>
            )}
          </p>
        </button>

        <div
          className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity duration-150
            group-hover:opacity-100 focus-within:opacity-100"
        >
          {failed && (
            <Tooltip content="Retry indexing">
              <button
                type="button"
                aria-label={`Retry ${document.filename}`}
                onClick={() => reingest.mutate(document.id)}
                className="grid h-6 w-6 cursor-pointer place-items-center rounded text-text-muted
                  transition-colors hover:bg-bg-subtle hover:text-accent"
              >
                <RotateCw
                  className={cn("h-3.5 w-3.5", reingest.isPending && "animate-spin")}
                />
              </button>
            </Tooltip>
          )}
          {ready && (
            <Tooltip content="Open PDF">
              <button
                type="button"
                aria-label={`Open ${document.filename}`}
                onClick={() => openDocument(document.id, 0)}
                className="grid h-6 w-6 cursor-pointer place-items-center rounded text-text-muted
                  transition-colors hover:bg-bg-subtle hover:text-accent"
              >
                <Eye className="h-3.5 w-3.5" />
              </button>
            </Tooltip>
          )}
          <Tooltip content="Delete">
            <button
              type="button"
              aria-label={`Delete ${document.filename}`}
              onClick={onDelete}
              className="grid h-6 w-6 cursor-pointer place-items-center rounded text-text-muted
                transition-colors hover:bg-danger/10 hover:text-danger"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </Tooltip>
        </div>
      </div>
    </div>
  );
}
