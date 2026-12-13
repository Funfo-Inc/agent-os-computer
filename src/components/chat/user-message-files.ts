import type { UserMessage } from "@ag-ui/core";
import type { AttachmentPreview } from "./attachment-preview-dialog";

export type InlineFileReferenceLookup = {
  byFilename: Map<string, AttachmentPreview>;
  /** This message's uploads, in order, for repeated names. */
  candidates?: Map<string, AttachmentPreview[]>;
};

export type FileReferenceSegment =
  | { kind: "text"; text: string }
  | { kind: "ref"; preview: AttachmentPreview; rawToken: string };

export function normalizeFilename(value: string): string {
  return value.trim().normalize("NFC").toLowerCase();
}

export function fileReferenceKey(file: AttachmentPreview): string {
  return file.driveObjectId || file.previewUrl || file.downloadUrl || normalizeFilename(file.filename);
}

/** Prefer the current message over a same-named file from an older turn. */
export function scopeFileReferenceLookup(
  thread: InlineFileReferenceLookup,
  files: AttachmentPreview[],
): InlineFileReferenceLookup {
  const byFilename = new Map(thread.byFilename);
  const candidates = new Map<string, AttachmentPreview[]>();
  for (const file of files) {
    const name = normalizeFilename(file.filename);
    const entries = candidates.get(name) ?? [];
    if (entries.some((entry) => fileReferenceKey(entry) === fileReferenceKey(file))) continue;
    entries.push(file);
    candidates.set(name, entries);
    byFilename.set(name, entries[0]);
  }
  return { byFilename, candidates };
}

/** Message parts also work before the thread-wide attachment list is hydrated. */
export function userMessageFiles(content: UserMessage["content"]): {
  files: AttachmentPreview[];
  documents: AttachmentPreview[];
} {
  const files: AttachmentPreview[] = [];
  const documents: AttachmentPreview[] = [];
  if (!content || typeof content === "string") return { files, documents };
  const seen = new Set<string>();
  for (const part of content) {
    if (!("source" in part)) continue;
    const meta = part.metadata && typeof part.metadata === "object"
      ? part.metadata as Record<string, unknown>
      : {};
    const mimeType = typeof meta.mimeType === "string" ? meta.mimeType : part.source.mimeType ?? "application/octet-stream";
    const filename = typeof meta.filename === "string" && meta.filename ? meta.filename : mimeType;
    const driveObjectId = typeof meta.driveObjectId === "string" && meta.driveObjectId ? meta.driveObjectId : null;
    const url = part.source.type === "url" ? part.source.value : "";
    const previewUrl = driveObjectId
      ? `/api/chat/attachments/${encodeURIComponent(driveObjectId)}/preview`
      : url;
    const preview: AttachmentPreview = { driveObjectId, filename, mimeType, previewUrl, downloadUrl: url || previewUrl };
    const key = fileReferenceKey(preview);
    if (seen.has(key)) continue;
    seen.add(key);
    files.push(preview);
    if (part.type === "document") documents.push(preview);
  }
  return { files, documents };
}

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** Normalize the comparison, but keep offsets into the original message. A
 * decomposed Japanese dakuten occupies two code units before normalization. */
function normalizedPrefix(value: string, maxLength: number) {
  let text = "";
  const ends: number[] = [];
  for (const { segment, index } of graphemes.segment(value)) {
    const normalized = segment.normalize("NFC").toLowerCase();
    text += normalized;
    for (let i = 0; i < normalized.length; i++) ends.push(index + segment.length);
    if (text.length >= maxLength) break;
  }
  return { text, ends };
}

/** Match the longest known filename, retaining spaces, newlines and raw text. */
export function tokenizeFileReferences(
  content: string,
  lookup: InlineFileReferenceLookup,
  occurrences = new Map<string, number>(),
): FileReferenceSegment[] {
  const out: FileReferenceSegment[] = [];
  const names = [...lookup.byFilename.keys()].filter(Boolean).sort((a, b) => b.length - a.length);
  if (!names.length) return content ? [{ kind: "text", text: content }] : [];
  let i = 0;
  while (i < content.length) {
    const next = content.indexOf("📎", i);
    if (next === -1) { out.push({ kind: "text", text: content.slice(i) }); break; }
    if (next > i) out.push({ kind: "text", text: content.slice(i, next) });
    let start = next + "📎".length;
    if (content[start] === " ") start++;
    const prefix = normalizedPrefix(content.slice(start), names[0].length);
    const name = names.find((candidate) => prefix.text.startsWith(candidate));
    if (!name) {
      out.push({ kind: "text", text: content.slice(next, start) });
      i = start;
      continue;
    }
    const candidates = lookup.candidates?.get(name) ?? [lookup.byFilename.get(name)!];
    const occurrence = occurrences.get(name) ?? 0;
    const preview = candidates[Math.min(occurrence, candidates.length - 1)];
    occurrences.set(name, occurrence + 1);
    i = start + prefix.ends[name.length - 1];
    out.push({ kind: "ref", preview, rawToken: content.slice(next, i) });
  }
  return out;
}

/** Legacy/file-only messages still need a pill for every unreferenced document. */
export function unreferencedDocuments(
  documents: AttachmentPreview[],
  segments: ReadonlyArray<{ kind: string; preview?: AttachmentPreview }>,
): AttachmentPreview[] {
  const used = new Set(segments.flatMap((segment) =>
    segment.kind === "ref" && segment.preview ? [fileReferenceKey(segment.preview)] : [],
  ));
  return documents.filter((file) => !used.has(fileReferenceKey(file)));
}
