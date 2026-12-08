import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatBytes(bytes: number): string {
  if (!bytes) return "0 KB";
  const units = ["B", "KB", "MB", "GB"];
  const exponent = Math.min(
    Math.floor(Math.log(bytes) / Math.log(1024)),
    units.length - 1,
  );
  const value = bytes / 1024 ** exponent;
  return `${value >= 10 || exponent === 0 ? Math.round(value) : value.toFixed(1)} ${units[exponent]}`;
}

export function formatRelativeTime(iso: string): string {
  // The API serialises naive UTC timestamps; append Z so they aren't read as local.
  const stamp = /[Z+]|-\d{2}:\d{2}$/.test(iso) ? iso : `${iso}Z`;
  const then = new Date(stamp).getTime();
  if (Number.isNaN(then)) return "";

  const seconds = Math.max(0, (Date.now() - then) / 1000);
  if (seconds < 60) return "just now";

  const minutes = seconds / 60;
  if (minutes < 60) return `${Math.floor(minutes)}m ago`;

  const hours = minutes / 60;
  if (hours < 24) return `${Math.floor(hours)}h ago`;

  const days = hours / 24;
  if (days < 7) return `${Math.floor(days)}d ago`;

  return new Date(stamp).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

/** "Annual Report 2024.pdf" -> "Annual Report 2024" */
export function stripExtension(filename: string): string {
  return filename.replace(/\.pdf$/i, "");
}

/** Truncate on a word boundary so previews don't end mid-word. */
export function truncate(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  const lastSpace = cut.lastIndexOf(" ");
  return `${cut.slice(0, lastSpace > max * 0.6 ? lastSpace : max)}…`;
}

export const STATUS_LABEL: Record<string, string> = {
  queued: "Queued",
  parsing: "Reading pages",
  embedding: "Building index",
  ready: "Ready",
  failed: "Failed",
};
