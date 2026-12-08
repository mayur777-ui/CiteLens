"use client";

import { AlertCircle, FileUp, Loader2 } from "lucide-react";
import { useCallback, useRef, useState } from "react";

import { useUploadDocuments } from "@/hooks/useDocuments";
import { cn } from "@/lib/utils";

export function UploadDropzone() {
  const [dragging, setDragging] = useState(false);
  const [progress, setProgress] = useState(0);
  const [rejected, setRejected] = useState<{ filename: string; reason: string }[]>(
    [],
  );
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const dragDepth = useRef(0);
  const upload = useUploadDocuments(setProgress);

  const handleFiles = useCallback(
    async (fileList: FileList | null) => {
      const files = Array.from(fileList ?? []).filter(
        (file) =>
          file.type === "application/pdf" || /\.pdf$/i.test(file.name),
      );
      if (!files.length) {
        setError("Select one or more PDF files to upload.");
        return;
      }

      setError(null);
      setRejected([]);
      setProgress(0);

      try {
        const result = await upload.mutateAsync(files);
        if (result.rejected.length) setRejected(result.rejected);
      } catch (uploadError) {
        setError((uploadError as Error).message);
      } finally {
        setProgress(0);
      }
    },
    [upload],
  );

  const busy = upload.isPending;

  return (
    <div className="px-3 pb-3">
      <div
        role="button"
        tabIndex={0}
        aria-label="Upload PDF files"
        aria-busy={busy}
        onClick={() => !busy && inputRef.current?.click()}
        onKeyDown={(event) => {
          if (!busy && (event.key === "Enter" || event.key === " ")) {
            event.preventDefault();
            inputRef.current?.click();
          }
        }}
        onDragEnter={(event) => {
          event.preventDefault();
          dragDepth.current += 1;
          setDragging(true);
        }}
        onDragOver={(event) => event.preventDefault()}
        onDragLeave={(event) => {
          event.preventDefault();
          dragDepth.current -= 1;
          if (dragDepth.current <= 0) {
            dragDepth.current = 0;
            setDragging(false);
          }
        }}
        onDrop={(event) => {
          event.preventDefault();
          dragDepth.current = 0;
          setDragging(false);
          if (!busy) void handleFiles(event.dataTransfer.files);
        }}
        className={cn(
          "group relative flex cursor-pointer flex-col items-center justify-center gap-2",
          "rounded-md border border-dashed px-4 py-5 text-center transition-colors duration-150",
          dragging
            ? "border-accent bg-accent-soft"
            : "border-border-strong bg-surface/60 hover:border-accent/60 hover:bg-surface",
          busy && "pointer-events-none opacity-80",
        )}
      >
        <input
          ref={inputRef}
          type="file"
          accept="application/pdf,.pdf"
          multiple
          hidden
          onChange={(event) => {
            void handleFiles(event.target.files);
            event.target.value = "";
          }}
        />

        {busy ? (
          <ProgressRing value={progress} />
        ) : (
          <div
            className={cn(
              "grid h-9 w-9 place-items-center rounded-md transition-colors duration-150",
              dragging
                ? "bg-accent text-accent-contrast"
                : "bg-bg-subtle text-text-muted group-hover:text-accent",
            )}
          >
            <FileUp className="h-4 w-4" />
          </div>
        )}

        <div className="space-y-0.5">
          <p className="text-[12.5px] font-medium text-text-base">
            {busy
              ? progress < 1
                ? "Uploading PDFs…"
                : "Processing…"
              : dragging
                ? "Drop to upload"
                : "Drop PDFs or browse"}
          </p>
          {!busy && (
            <p className="text-[11px] text-text-faint">Up to 50 MB per file</p>
          )}
        </div>
      </div>

      {(error || rejected.length > 0) && (
        <div className="mt-2 space-y-1 rounded-md border border-danger/30 bg-danger/10 p-2.5">
          {error && (
            <p className="flex items-start gap-1.5 text-[11px] leading-snug text-danger">
              <AlertCircle className="mt-px h-3 w-3 shrink-0" />
              {error}
            </p>
          )}
          {rejected.map((item) => (
            <p
              key={item.filename}
              className="flex items-start gap-1.5 text-[11px] leading-snug text-danger"
            >
              <AlertCircle className="mt-px h-3 w-3 shrink-0" />
              <span>
                <span className="font-medium">{item.filename}:</span>{" "}
                {item.reason}
              </span>
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

function ProgressRing({ value }: { value: number }) {
  const radius = 14;
  const circumference = 2 * Math.PI * radius;

  if (value >= 1) {
    return (
      <div className="grid h-9 w-9 place-items-center">
        <Loader2 className="h-4 w-4 animate-spin text-accent" />
      </div>
    );
  }

  return (
    <div className="relative grid h-9 w-9 place-items-center">
      <svg className="h-9 w-9 -rotate-90" viewBox="0 0 36 36">
        <circle
          cx="18"
          cy="18"
          r={radius}
          fill="none"
          strokeWidth="2.5"
          className="stroke-border-strong"
        />
        <circle
          cx="18"
          cy="18"
          r={radius}
          fill="none"
          strokeWidth="2.5"
          strokeLinecap="round"
          className="stroke-accent transition-[stroke-dashoffset] duration-200"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - value)}
        />
      </svg>
      <span className="absolute text-[9px] font-semibold tabular-nums">
        {Math.round(value * 100)}
      </span>
    </div>
  );
}
