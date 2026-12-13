"use client";

import { Download, ExternalLink, HardDrive, PenLine } from "lucide-react";
import * as React from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { isMarkableImageMime } from "@/lib/chat/image-markup";
import { useT } from "@/lib/i18n";
import {
  FileViewerCore,
  FileViewerLoading,
} from "@/components/workspace-preview/file-viewer-core";
import { pickRenderer } from "@/components/workspace-preview/dispatch";

export type AttachmentPreview = {
  driveObjectId: string | null;
  filename: string;
  mimeType: string;
  downloadUrl: string;
  previewUrl: string;
};

// Renderers we can drive directly from the chat attachment's `previewUrl`
// (the renderer fetches bytes on its own — PDF, sheets, docx, images,
// audio/video, fallback). Text-based renderers (markdown, code) instead
// require us to fetch the body string ourselves and pass it in as
// `content`, which is what `textKindsNeedingFetch` covers below.
const textKindsNeedingFetch = new Set(["markdown", "code"]);

/**
 * Rich preview modal for any chat-thread attachment. Backed by the same
 * `FileViewerCore` we use for workspace files, so xlsx / docx / pdf /
 * images / sheets / code / markdown all get format-specific renderers
 * instead of a plain `<iframe>`. The dialog itself is source-agnostic —
 * we feed `FileViewerCore` pre-resolved `inlineUrl` / `downloadUrl`
 * pointing at the chat attachment endpoint, and for text formats we
 * pre-fetch the body so the markdown / code renderers can run on the
 * client.
 *
 * Used both by inline `📎 filename` chips inside message bubbles and by
 * the new document chips above user messages — anywhere a chat
 * attachment is surfaced.
 */
export function AttachmentPreviewDialog({
  preview,
  onOpenChange,
  onMarkUp,
}: {
  preview: AttachmentPreview | null;
  onOpenChange: (open: boolean) => void;
  /**
   * Draw on this picture and attach the result to the next message. Passed
   * only where there is a composer to take it; offered only for an uploaded
   * PNG, JPEG or WebP.
   */
  onMarkUp?: (file: { driveObjectId: string; filename: string; mimeType: string }) => void;
}) {
  const t = useT();

  const rendererKind = React.useMemo(() => {
    if (!preview) return null;
    return pickRenderer({
      name: preview.filename,
      path: preview.filename,
      contentType: preview.mimeType,
    });
  }, [preview]);

  const needsTextFetch =
    rendererKind !== null && textKindsNeedingFetch.has(rendererKind);

  const [textContent, setTextContent] = React.useState<string | null>(null);
  const [textError, setTextError] = React.useState<string | null>(null);
  const [textLoading, setTextLoading] = React.useState(false);

  React.useEffect(() => {
    if (!preview || !needsTextFetch) {
      setTextContent(null);
      setTextError(null);
      setTextLoading(false);
      return;
    }
    const ctrl = new AbortController();
    setTextContent(null);
    setTextError(null);
    setTextLoading(true);
    (async () => {
      try {
        const res = await fetch(preview.previewUrl, {
          signal: ctrl.signal,
          credentials: "same-origin",
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        // Decode encoding-aware instead of res.text() (which always assumes
        // UTF-8). Some workspace outputs are NOT UTF-8 — most notably a 全銀
        // 総合振込 file, which is fixed-length CP932 (Shift_JIS) with half-width
        // katakana; decoding those bytes as UTF-8 turns the whole preview into
        // mojibake boxes. Try strict UTF-8 first (covers all normal files), and
        // fall back to Shift_JIS only when the bytes aren't valid UTF-8.
        const buf = await res.arrayBuffer();
        let body: string;
        try {
          body = new TextDecoder("utf-8", { fatal: true }).decode(buf);
        } catch {
          body = new TextDecoder("shift_jis").decode(buf);
        }
        setTextContent(body);
      } catch (err) {
        if ((err as { name?: string } | null)?.name === "AbortError") return;
        setTextError(err instanceof Error ? err.message : String(err));
      } finally {
        // Skip for an aborted request: switching previews aborts the old
        // fetch after the new one set loading=true — clearing here would
        // render the empty body while the live fetch is still in flight.
        if (!ctrl.signal.aborted) setTextLoading(false);
      }
    })();
    return () => ctrl.abort();
  }, [preview, needsTextFetch]);

  return (
    <Dialog open={preview !== null} onOpenChange={onOpenChange}>
      <DialogContent
        className="flex h-[90vh] w-[90vw] max-w-[90vw] flex-col gap-0 overflow-hidden p-0"
        showCloseButton
      >
        <DialogHeader className="border-b pr-12">
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 items-center gap-2">
                <Badge
                  variant="secondary"
                  className="shrink-0"
                  title={t("Files from your Drive — persist across threads")}
                >
                  <HardDrive /> {t("Drive")}
                </Badge>
                <DialogTitle className="truncate text-sm font-medium">
                  {preview?.filename ?? t("Attachment")}
                </DialogTitle>
              </div>
              <DialogDescription className="truncate text-[11px] text-muted-foreground">
                {preview?.mimeType ?? t("File preview")}
              </DialogDescription>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {onMarkUp && preview?.driveObjectId && isMarkableImageMime(preview.mimeType) ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    onMarkUp({
                      driveObjectId: preview.driveObjectId!,
                      filename: preview.filename,
                      mimeType: preview.mimeType,
                    })
                  }
                >
                  <PenLine className="size-3.5" />
                  {t("Mark up")}
                </Button>
              ) : null}
              {preview?.previewUrl ? (
                <Button
                  size="sm"
                  variant="ghost"
                  nativeButton={false}
                  render={
                    <a
                      href={preview.previewUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={t("Open in new tab")}
                      title={t("Open in new tab")}
                    />
                  }
                >
                  <ExternalLink className="size-3.5" />
                  {t("Open in new tab")}
                </Button>
              ) : null}
              {preview?.downloadUrl ? (
                <Button
                  size="sm"
                  variant="outline"
                  nativeButton={false}
                  render={
                    <a
                      href={preview.downloadUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={t("Download")}
                      title={t("Download")}
                    />
                  }
                >
                  <Download className="size-3.5" />
                  {t("Download")}
                </Button>
              ) : null}
            </div>
          </div>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-hidden">
          {preview ? (
            needsTextFetch && textLoading ? (
              <FileViewerLoading />
            ) : (
              <FileViewerCore
                name={preview.filename}
                path={preview.filename}
                contentType={preview.mimeType}
                content={textContent}
                // When we couldn't fetch the text body (transport error
                // or non-text format) flag the body as binary so the
                // text-based renderers fall through to the fallback
                // panel instead of rendering an empty string.
                binary={
                  !needsTextFetch || textContent === null || textError !== null
                }
                inlineUrl={preview.previewUrl}
                downloadUrl={preview.downloadUrl}
              />
            )
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
