/**
 * Model-facing attachment reference lines (PDF → gpt_ocr, etc.) must not
 * appear in the user chat bubble. Shared strip/parse helpers for hydration,
 * Copilot message mapping, and memory persistence.
 */

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** One block emitted by `formatAttachmentToolReference` in attachments.ts */
const ATTACHMENT_TOOL_REFERENCE_BLOCK_RE =
  /Attached file: ([^\n]+) \(([^,\n)]+)(?:, ([0-9]+) bytes)?\)\s*\n?\s*drive_object_id:\s*([0-9a-f-]{36})(?:[^\n]*)?/gi;

export type ParsedAttachmentToolReference = {
  driveObjectId: string;
  filename: string;
  mimeType: string;
  sizeBytes: number | null;
};

export function isAttachmentToolReferenceText(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed.startsWith("Attached file:")) return false;
  return /drive_object_id:\s*[0-9a-f-]{36}/i.test(trimmed);
}

export function parseAttachmentToolReferences(
  body: string,
): ParsedAttachmentToolReference[] {
  const out: ParsedAttachmentToolReference[] = [];
  const seen = new Set<string>();
  for (const match of body.matchAll(ATTACHMENT_TOOL_REFERENCE_BLOCK_RE)) {
    const driveObjectId = match[4]?.trim() ?? "";
    if (!UUID_RE.test(driveObjectId) || seen.has(driveObjectId)) continue;
    seen.add(driveObjectId);
    out.push({
      driveObjectId,
      filename: match[1]?.trim() || "file",
      mimeType: match[2]?.trim() || "application/octet-stream",
      sizeBytes: match[3] ? Number.parseInt(match[3], 10) : null,
    });
  }
  return out;
}

export function stripAttachmentToolReferences(body: string): string {
  return body
    .replace(ATTACHMENT_TOOL_REFERENCE_BLOCK_RE, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
