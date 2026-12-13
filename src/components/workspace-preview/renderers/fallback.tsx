"use client";

import { Download, FileQuestion } from "lucide-react";
import * as React from "react";

import { buttonVariants } from "@/components/ui/button";
import { useT } from "@/lib/i18n";

import { formatPreviewBytes } from "../format";

/**
 * Catch-all panel used when (a) the extension isn't on our renderer list,
 * (b) the server returned `file too large for preview` and the byte path
 * is off-limits, or (c) the in-browser renderer threw. Always surfaces the
 * download URL so the user can hand off to a native viewer.
 */
export function FallbackRenderer({
  name,
  size,
  contentType,
  downloadUrl,
  reason,
}: {
  name: string;
  size?: number;
  contentType?: string;
  downloadUrl: string;
  reason?: string;
}) {
  const t = useT();
  return (
    <div className="flex h-full min-h-0 w-full flex-col items-center justify-center gap-4 p-6 text-center">
      <div className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <FileQuestion className="size-6" />
      </div>
      <div className="space-y-1">
        <div className="text-sm font-medium">{name}</div>
        <p className="text-[11px] leading-relaxed text-muted-foreground">
          {reason ?? t("Preview not available for this file type.")}
        </p>
        <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 pt-1 text-[10px] text-muted-foreground">
          {contentType ? <span>{contentType}</span> : null}
          {typeof size === "number" ? <span>{formatPreviewBytes(size)}</span> : null}
        </div>
      </div>
      <a
        href={downloadUrl}
        target="_blank"
        rel="noopener noreferrer"
        className={buttonVariants({ variant: "outline", size: "sm" })}
      >
        <Download className="size-3.5" /> {t("Download")}
      </a>
    </div>
  );
}

export default FallbackRenderer;
