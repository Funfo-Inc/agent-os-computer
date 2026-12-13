/**
 * Which workspace file formats are previewed by converting them to PDF on the
 * runtime (LibreOffice) instead of rendering them in the browser.
 *
 * Deliberately free of `server-only` so BOTH sides can import the one list: the
 * client-side renderer dispatch (`@/components/workspace-preview/dispatch`) and
 * the server-side converter (`workspace-file-render-pdf.ts`). Two copies would
 * drift, and drift here is silent — a format the client routes to conversion
 * but the server rejects shows an error panel, and the reverse loses a preview
 * nobody notices is missing.
 *
 * NOT on this list, on purpose:
 *   - `.docx` — `docx-preview` renders it client-side, no runtime round-trip.
 *   - `.xlsx` / `.xls` / `.csv` — SheetJS, same reason.
 *   - `.pdf` — already a PDF.
 */
export const PDF_RENDERABLE_EXTENSIONS: ReadonlySet<string> = new Set([
  // Slide decks: the formats with no in-browser renderer worth shipping.
  "pptx",
  "ppt",
  "ppsx",
  "pps",
  "odp",
  // Legacy word-processing formats the authoring libraries can't open either.
  "doc",
  "odt",
  "rtf",
]);

/** MIME types for the same set, for when the filename carries no extension. */
export const PDF_RENDERABLE_MIMES: ReadonlySet<string> = new Set([
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/vnd.openxmlformats-officedocument.presentationml.slideshow",
  "application/vnd.ms-powerpoint",
  "application/vnd.oasis.opendocument.presentation",
  "application/msword",
  "application/vnd.oasis.opendocument.text",
  "application/rtf",
]);

export function isPdfRenderable(filePath: string): boolean {
  const ext = (filePath.split(".").pop() ?? "").toLowerCase();
  return PDF_RENDERABLE_EXTENSIONS.has(ext);
}
