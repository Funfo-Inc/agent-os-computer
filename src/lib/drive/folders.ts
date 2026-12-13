import "server-only";

import { supabaseAdmin } from "@/lib/supabase/server";
import { DRIVE_OBJECT_COLUMNS, validateFilename } from "@/lib/drive/objects";
import type { DriveObjectRow } from "@/lib/supabase/types";

/**
 * Auto-create a nested folder path inside a tenant's Drive, returning the
 * leaf folder. Walks `segments` left-to-right under the supplied
 * `rootParentId` (null = tenant root). For each segment we look up an
 * existing live `kind='folder'` sibling first; if missing, we insert a new
 * folder owned by `ownerUserId`. The unique sibling-name index is the
 * race tiebreaker — a 23505 means another caller created the same folder
 * concurrently, so we retry the lookup and use that row instead of
 * surfacing a confusing error.
 *
 * Used by chat attachments to land files at
 *   <user email>/Chat uploads/<file>
 * without forcing the operator to pre-create the structure manually.
 */
export async function ensureFolderPath(input: {
  tenantId: string;
  ownerUserId: string;
  segments: string[];
  rootParentId?: string | null;
  /**
   * Origin to stamp on auto-created folders. Defaults to `user_upload`,
   * matching the existing /api/drive/folders behaviour. Pass an explicit
   * value when an agent-driven flow is creating the structure.
   */
  origin?: DriveObjectRow["origin"];
}): Promise<DriveObjectRow> {
  const segments = input.segments
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  if (segments.length === 0) {
    throw new Error("ensureFolderPath: at least one segment is required");
  }

  const admin = supabaseAdmin();
  const origin = input.origin ?? "user_upload";
  let parentId: string | null = input.rootParentId ?? null;
  let leaf: DriveObjectRow | null = null;

  for (const rawName of segments) {
    const validated = validateFilename(rawName);
    if (!validated.ok) {
      throw new Error(
        `ensureFolderPath: invalid segment "${rawName}" (${validated.error})`,
      );
    }
    const filename = validated.value;

    const existing = await findLiveFolder(
      input.tenantId,
      input.ownerUserId,
      parentId,
      filename,
    );
    if (existing) {
      leaf = existing;
      parentId = existing.id;
      continue;
    }

    // Try to insert; if a concurrent caller wins the race the unique
    // (tenant_id, parent_id, filename, kind) index returns 23505 and we
    // fall back to the now-existing row.
    const insert = await admin
      .from("drive_objects")
      .insert({
        tenant_id: input.tenantId,
        parent_id: parentId,
        kind: "folder",
        filename,
        owner_user_id: input.ownerUserId,
        origin,
        visibility: "tenant",
        status: "ready",
      })
      .select(DRIVE_OBJECT_COLUMNS)
      .single<DriveObjectRow>();
    if (!insert.error && insert.data) {
      leaf = insert.data;
      parentId = insert.data.id;
      continue;
    }
    if (insert.error?.code === "23505") {
      const racedWinner = await findLiveFolder(
        input.tenantId,
        input.ownerUserId,
        parentId,
        filename,
      );
      if (racedWinner) {
        leaf = racedWinner;
        parentId = racedWinner.id;
        continue;
      }
    }
    throw new Error(
      `ensureFolderPath: insert failed for "${filename}" (${insert.error?.message ?? "unknown error"})`,
    );
  }

  if (!leaf) {
    // Defensive — the loop guarantees this at least once when segments > 0.
    throw new Error("ensureFolderPath: no leaf folder produced");
  }
  return leaf;
}

async function findLiveFolder(
  tenantId: string,
  ownerUserId: string,
  parentId: string | null,
  filename: string,
): Promise<DriveObjectRow | null> {
  let query = supabaseAdmin()
    .from("drive_objects")
    .select(DRIVE_OBJECT_COLUMNS)
    .eq("tenant_id", tenantId)
    .eq("owner_user_id", ownerUserId)
    .eq("kind", "folder")
    .eq("filename", filename)
    .is("trashed_at", null);
  query = parentId === null ? query.is("parent_id", null) : query.eq("parent_id", parentId);
  const { data, error } = await query.maybeSingle<DriveObjectRow>();
  if (error) {
    throw new Error(`ensureFolderPath: lookup failed (${error.message})`);
  }
  return data ?? null;
}

/**
 * Sanitize a user identifier (typically an email) into a value that's safe
 * to use as a Drive folder name. Falls back to `fallback` when the input
 * is empty or contains only characters Drive's filename validator rejects.
 */
export function safeFolderNameForUser(
  raw: string | null | undefined,
  fallback: string,
): string {
  const candidate = (raw ?? "").trim();
  if (!candidate) return fallback;
  // The unicode range strips control chars; `/` and `\` are the only
  // structural separators Drive forbids, so a simple replace keeps emails
  // (`user@example.com`), display names, and ASCII punctuation intact.
  const cleaned = candidate.replace(/[\u0000-\u001f\u007f/\\]/g, "_").slice(0, 255);
  if (cleaned === "." || cleaned === "..") return fallback;
  return cleaned.length > 0 ? cleaned : fallback;
}

/** Folder name for chat-uploaded files within each user's Drive root. */
export const CHAT_UPLOADS_FOLDER_NAME = "Chat uploads";

/** Folder name for files attached to feed-channel messages, same layout. */
export const FEED_UPLOADS_FOLDER_NAME = "Feed uploads";

/** Folder name for videos someone adds to a Project Page from its editor,
 * same layout. A Page plays them from Drive (`video:<id>`, page-embeds.ts). */
export const PAGE_UPLOADS_FOLDER_NAME = "Page uploads";
