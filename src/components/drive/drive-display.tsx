"use client";

import { Database, FileCode2, FileText, Film, Folder, Image as ImageIcon, User, Users } from "lucide-react";

import { isLocalOwnerFolder, LOCAL_UPLOADS_FOLDER_LABEL } from "@/components/drive/local-drive";
import { Badge } from "@/components/ui/badge";
import type { DriveObjectRow } from "@/lib/supabase/types";
import { useT } from "@/lib/i18n";
import { isLocalEdition, localOwnerEmail } from "@/lib/local-edition";

export type DriveBucket = "documents" | "images" | "video" | "audio" | "code" | "data" | "other";

export const DRIVE_BUCKET_LABELS: Record<DriveBucket, string> = {
  documents: "Documents",
  images: "Images",
  video: "Video",
  audio: "Audio",
  code: "Code",
  data: "Data",
  other: "Other",
};

export const CHAT_UPLOADS_FOLDER_LABEL = "Chat uploads";

export function formatDriveDisplayName(name: string, t: ReturnType<typeof useT>): string {
  if (name === CHAT_UPLOADS_FOLDER_LABEL) return t("Chat uploads");
  return hideLocalOwnerAddress(name, t);
}

/**
 * A personal edition files uploads under its made-up owner address, which is
 * never shown (local-drive.ts): that folder reads "Uploads". Every other
 * name, and every name in the cloud, comes back as it is. For the places that
 * show folder names as stored (the move dialog, the chat's file picker).
 */
export function hideLocalOwnerAddress(name: string, t: ReturnType<typeof useT>): string {
  if (isLocalEdition() && isLocalOwnerFolder(name, localOwnerEmail())) return t(LOCAL_UPLOADS_FOLDER_LABEL);
  return name;
}

/**
 * The Access column says whose a row is and whether it was shared. A personal
 * edition has one person and no sharing, so its lists leave the column out.
 */
export function showsDriveAccess(): boolean {
  return !isLocalEdition();
}

/**
 * The file list's columns: check box, name, size (wide only), access (not on
 * a phone), date, actions. Without the Access column in a personal edition.
 * Both strings are written out so Tailwind finds their classes.
 */
export const DRIVE_LIST_GRID_CLASS = isLocalEdition()
  ? "grid-cols-[28px_1fr_180px_28px] max-md:grid-cols-[28px_1fr_88px_28px] @4xl:grid-cols-[28px_1fr_120px_180px_28px]"
  : "grid-cols-[28px_1fr_140px_180px_28px] max-md:grid-cols-[28px_1fr_88px_28px] @4xl:grid-cols-[28px_1fr_120px_140px_180px_28px]";

export function hasDraggedFiles(dataTransfer: DataTransfer | null): boolean {
  return Array.from(dataTransfer?.types ?? []).includes("Files");
}

export function driveKindTintFor(row: DriveObjectRow) {
  if (row.kind === "folder") return "text-sky-600 dark:text-sky-400";
  const mime = (row.mime_type ?? "").toLowerCase();
  if (mime.startsWith("image/")) return "text-rose-600 dark:text-rose-400";
  if (mime.startsWith("video/")) return "text-violet-600 dark:text-violet-400";
  if (mime.startsWith("audio/")) return "text-fuchsia-600 dark:text-fuchsia-400";
  if (
    mime === "application/json" ||
    mime === "application/xml" ||
    mime.startsWith("text/x-") ||
    mime === "text/javascript" ||
    mime === "text/css" ||
    mime === "text/html"
  )
    return "text-emerald-600 dark:text-emerald-400";
  if (
    mime === "application/zip" ||
    mime === "application/gzip" ||
    mime === "application/x-tar" ||
    mime === "application/octet-stream"
  )
    return "text-amber-600 dark:text-amber-400";
  return "text-muted-foreground";
}

export function DriveRowIcon({
  row,
  className,
}: {
  row: DriveObjectRow;
  className?: string;
}) {
  if (row.kind === "folder") return <Folder className={className} />;
  const mime = (row.mime_type ?? "").toLowerCase();
  if (mime.startsWith("image/")) return <ImageIcon className={className} />;
  if (mime.startsWith("video/")) return <Film className={className} />;
  if (
    mime === "application/json" ||
    mime === "application/xml" ||
    mime.startsWith("text/x-") ||
    mime === "text/javascript" ||
    mime === "text/css" ||
    mime === "text/html"
  )
    return <FileCode2 className={className} />;
  if (
    mime === "application/zip" ||
    mime === "application/gzip" ||
    mime === "application/x-tar" ||
    mime === "application/octet-stream"
  )
    return <Database className={className} />;
  return <FileText className={className} />;
}

export function formatDriveBytes(input: number | null | undefined): string {
  if (input === null || input === undefined) return "—";
  if (input <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = input;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i += 1;
  }
  const decimals = value >= 100 || i === 0 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(decimals)} ${units[i]}`;
}

/** "just now" / "5m ago" / a date after a week, in the app's language when `t` and `locale` are given. */
export function formatRelative(
  iso: string | null,
  t: (key: string, values?: Record<string, string | number>) => string = (key, values) =>
    key.replace(/\{(\w+)\}/g, (_, name: string) => String(values?.[name] ?? "")),
  locale?: string,
): string {
  if (!iso) return "—";
  const ms = Date.now() - new Date(iso).getTime();
  if (Number.isNaN(ms)) return "—";
  const sec = Math.max(0, Math.floor(ms / 1000));
  if (sec < 60) return t("just now");
  const min = Math.floor(sec / 60);
  if (min < 60) return t("{n}m ago", { n: min });
  const hr = Math.floor(min / 60);
  if (hr < 24) return t("{n}h ago", { n: hr });
  const day = Math.floor(hr / 24);
  if (day < 7) return t("{n}d ago", { n: day });
  return new Date(iso).toLocaleDateString(locale);
}

export function DriveAccessBadge({
  shared = false,
  ownerLabel = null,
}: {
  shared?: boolean;
  /**
   * When set (workspace-owner view of another member's row), the badge names
   * the owning member instead of the personal "Only me" / "Shared with me".
   */
  ownerLabel?: string | null;
}) {
  const t = useT();

  if (ownerLabel) {
    return (
      <Badge
        variant="secondary"
        className="h-4 max-w-full gap-1 px-1.5 text-[10px]"
        title={ownerLabel}
      >
        <Users className="size-2.5 shrink-0" />
        <span className="truncate">{ownerLabel}</span>
      </Badge>
    );
  }

  return (
    <Badge variant="secondary" className="h-4 gap-1 px-1.5 text-[10px]">
      {shared ? <Users className="size-2.5" /> : <User className="size-2.5" />}
      {shared ? t("Shared with me") : t("Only me")}
    </Badge>
  );
}

export type DrivePreviewKind = "image" | "pdf" | "text" | "video" | "audio" | "unsupported";

export function drivePreviewKind(row: DriveObjectRow): DrivePreviewKind {
  const mime = (row.mime_type ?? "").toLowerCase();
  const filename = row.filename.toLowerCase();
  if (mime.startsWith("image/")) return "image";
  if (mime === "application/pdf" || filename.endsWith(".pdf")) return "pdf";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  if (
    mime.startsWith("text/") ||
    mime === "application/json" ||
    mime === "application/xml" ||
    mime === "application/javascript" ||
    mime === "application/x-javascript" ||
    /\.(csv|json|md|txt|xml|html|css|js|ts|tsx|jsx|yaml|yml|log)$/i.test(filename)
  ) {
    return "text";
  }
  return "unsupported";
}

export function canPreviewDriveRow(row: DriveObjectRow): boolean {
  return row.kind === "file" && row.status === "ready";
}
