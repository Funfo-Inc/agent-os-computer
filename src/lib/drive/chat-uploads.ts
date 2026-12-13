import "server-only";

import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * Shared helpers for routes that land files in the user's Drive under
 * `<email>/Chat uploads/<YYYY-MM-DD>/` — the browser-direct chat upload
 * (`/api/chat/attachments`) and the agent-workspace attach copy
 * (`/api/workspace/file/attach`).
 */

/**
 * The per-day folder name (`YYYY-MM-DD`) chat attachments are grouped under.
 *
 * We bucket by the operator's local calendar date rather than UTC so a
 * late-night upload doesn't land in the previous day's folder. Agent OS is a
 * Japan-first product, so Asia/Tokyo is the right default; there's no
 * per-user timezone to thread through yet. `en-CA` yields the ISO-ordered
 * `YYYY-MM-DD` shape that sorts lexicographically in the Drive listing.
 */
export function uploadDateFolderName(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

/**
 * Find a filename that doesn't collide with an existing live sibling. We
 * try `name.ext`, `name (2).ext`, `name (3).ext` ... up to 50 before
 * giving up and appending a timestamp slug. This mirrors the Finder /
 * Drive convention users already expect.
 */
export async function pickAvailableFilename(
  tenantId: string,
  parentId: string | null,
  filename: string,
): Promise<string> {
  const admin = supabaseAdmin();
  const ext = extractExtension(filename);
  const stem = ext ? filename.slice(0, -ext.length - 1) : filename;
  const candidates: string[] = [filename];
  for (let i = 2; i <= 50; i += 1) {
    candidates.push(`${stem} (${i})${ext ? `.${ext}` : ""}`);
  }
  candidates.push(`${stem}-${Date.now().toString(36)}${ext ? `.${ext}` : ""}`);

  let query = admin
    .from("drive_objects")
    .select("filename")
    .eq("tenant_id", tenantId)
    .is("trashed_at", null)
    .in("filename", candidates);
  // Root-level siblings carry a null parent, which `.eq` never matches.
  query = parentId === null ? query.is("parent_id", null) : query.eq("parent_id", parentId);
  const { data, error } = await query;
  if (error) {
    // Don't fail the upload over collision detection — fall back to the
    // timestamp variant which is statistically unique.
    return candidates[candidates.length - 1] as string;
  }
  const taken = new Set((data ?? []).map((r) => r.filename as string));
  for (const candidate of candidates) {
    if (!taken.has(candidate)) return candidate;
  }
  return candidates[candidates.length - 1] as string;
}

function extractExtension(filename: string): string {
  const dot = filename.lastIndexOf(".");
  if (dot <= 0 || dot === filename.length - 1) return "";
  const ext = filename.slice(dot + 1);
  // Cap at a sensible length so multi-dot names like "thing.tar.gz" don't
  // produce comically-long suffix variants.
  if (ext.length > 16) return "";
  return ext;
}
