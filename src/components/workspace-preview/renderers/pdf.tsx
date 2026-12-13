"use client";

import * as React from "react";

/**
 * Render PDFs via the browser's built-in PDF viewer (Chrome / Edge's
 * PDFium, Firefox's native pdf.js, Safari's PDFKit) using a plain
 * `<iframe>`. Every desktop browser ships its own viewer with page
 * navigation, zoom, search, print, and download already wired up, so we
 * don't need to bring in `react-pdf` / `pdfjs-dist` (~600KB minified +
 * a separate ~1MB worker) just to draw our own toolbar.
 *
 * Why we DON'T use pdfjs-in-page here:
 *   - First-paint cost was dominated by downloading + parsing the
 *     pdfjs main bundle and worker before any pixels appeared.
 *   - In-JS rasterization on the main worker thread is much slower
 *     than the browser-native viewers for image-heavy scans.
 *   - We weren't using any pdfjs-specific surface area (annotation
 *     layer edits, custom overlays, etc.) — only page nav + zoom,
 *     which the native viewer already provides.
 *
 * `inlineUrl` points at a same-origin endpoint that serves the PDF
 * bytes with `Content-Type: application/pdf` — that's what triggers
 * inline rendering instead of a forced download in every major
 * browser. Both chat attachment URLs
 * (`/api/chat/attachments/<id>/preview`) and workspace file URLs
 * (`/api/workspace/file?...&mode=inline`) set this header today.
 *
 * The optional URL fragment `#toolbar=1&navpanes=0` is a no-op outside
 * Chromium but it's the documented PDFium hint to keep the toolbar
 * visible while hiding the side panel — i.e. give us a clean viewing
 * surface without a giant outline tree taking up half the modal.
 */
export function PdfRenderer({
  inlineUrl,
}: {
  inlineUrl: string;
}) {
  const src = React.useMemo(() => {
    if (!inlineUrl) return "";
    // Don't double-append the hint if a fragment is already on the URL.
    return inlineUrl.includes("#")
      ? inlineUrl
      : `${inlineUrl}#toolbar=1&navpanes=0`;
  }, [inlineUrl]);

  if (!src) {
    return null;
  }

  return (
    <iframe
      src={src}
      title="PDF preview"
      // Native PDF viewers paint chrome that already includes a border
      // and shadow; we just fill the host surface.
      className="h-full w-full border-0 bg-muted/20"
    />
  );
}

export default PdfRenderer;
