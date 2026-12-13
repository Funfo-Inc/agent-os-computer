import type { WorkspaceEntry, WorkspaceFileResponse } from "@/components/shell/types";
import type { RendererKind } from "@/components/workspace-preview/dispatch";
import { readWorkbook } from "@/components/workspace-preview/read-workbook";

export type FileThumbnail =
  | { kind: "image" | "pdf"; blob: Blob }
  | { kind: "sheet"; rows: string[][] }
  | { kind: "text"; lines: string[] };

const MAX_THUMBNAIL_SOURCE_BYTES = 8 * 1024 * 1024;

export async function loadFileThumbnail(
  apiFetch: typeof fetch,
  agentSlug: string,
  file: WorkspaceEntry,
  kind: RendererKind,
  signal: AbortSignal,
): Promise<FileThumbnail | null> {
  const params = new URLSearchParams({ agent: agentSlug, path: file.path });
  const url = `/api/workspace/file?${params}`;
  if (kind === "markdown" || kind === "code") {
    const response = await apiFetch(url, { signal });
    if (!response.ok) return null;
    const body: WorkspaceFileResponse = await response.json();
    const lines = body.content?.trim().slice(0, 900).split(/\r?\n/).filter(Boolean).slice(0, 7);
    return lines?.length ? { kind: "text", lines } : null;
  }
  // Opening the full preview is always available. Scrolling the grid only
  // reads small sources, and never starts a document conversion.
  const office = /\.(docx|pptx)$/i.test(file.name);
  if (file.size == null || file.size > MAX_THUMBNAIL_SOURCE_BYTES ||
      !(office || kind === "image" || kind === "sheet" || kind === "pdf")) return null;
  if (kind === "pdf" && !navigator.pdfViewerEnabled) return null;
  const response = await apiFetch(`${url}&mode=inline`, { signal });
  if (!response.ok) return null;
  if (kind === "image") return { kind, blob: await response.blob() };
  if (kind === "pdf") return { kind, blob: new Blob([await response.arrayBuffer()], { type: "application/pdf" }) };
  const bytes = await response.arrayBuffer();
  signal.throwIfAborted();
  if (kind === "sheet") {
    const XLSX = await import("xlsx");
    const book = readWorkbook(XLSX, bytes, file.name, { sheets: 0, sheetRows: 6 });
    const sheet = book.Sheets[book.SheetNames[0] ?? ""];
    if (!sheet || !sheet["!ref"]) return null;
    const range = XLSX.utils.decode_range(sheet["!ref"]);
    range.e.c = Math.min(range.e.c, range.s.c + 3);
    range.e.r = Math.min(range.e.r, range.s.r + 5);
    const rows = XLSX.utils.sheet_to_json<string[]>(sheet, { range, header: 1, raw: false, defval: "" });
    return { kind: "sheet", rows };
  }
  const { unzipSync, strFromU8 } = await import("fflate");
  const documentPath = kind === "docx" ? "word/document.xml" : "ppt/slides/slide1.xml";
  const entries = unzipSync(new Uint8Array(bytes), {
    filter: (entry) => entry.originalSize <= 1024 * 1024 &&
      (entry.name === documentPath || /^docProps\/thumbnail\.(jpeg|jpg|png)$/i.test(entry.name)),
  });
  const cover = Object.keys(entries).find((name) => name.startsWith("docProps/"));
  if (cover) {
    const blob = new Blob([new Uint8Array(entries[cover]!)], { type: cover.endsWith(".png") ? "image/png" : "image/jpeg" });
    return { kind: "image", blob };
  }
  if (!entries[documentPath]) return null;
  const xml = new DOMParser().parseFromString(strFromU8(entries[documentPath]), "application/xml");
  const lines = Array.from(xml.getElementsByTagNameNS("*", "p"), (p) =>
    Array.from(p.getElementsByTagNameNS("*", "t"), (run) => run.textContent).join("").trim(),
  ).filter(Boolean).slice(0, 7);
  return lines.length ? { kind: "text", lines } : null;
}
