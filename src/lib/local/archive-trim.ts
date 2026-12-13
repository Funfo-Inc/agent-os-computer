import "server-only";

import { isLocalEdition, localRuntimeTarget } from "@/lib/local-edition";
import { deleteObject } from "@/lib/r2/client";
import { supabaseAdmin } from "@/lib/supabase/server";

import { localArchiveMaxBytes, piecesOverBudget } from "./archive-budget";

/**
 * Keep a local edition's archives inside their size limit
 * (`archive-budget.ts`): archived trace days and archived run logs share one
 * number of bytes, and when they pass it the oldest days are deleted, file and
 * record.
 *
 * This deletes, so it refuses unless everything says "this machine": a local
 * edition, the agent computer this edition started, a record that says its
 * provider is local, and a file store at a loopback address. A cloud
 * deployment keeps every archive and never reaches the delete.
 */

type Piece = {
  table: "observability_archive_partitions" | "background_run_log_archives";
  id: string;
  day: string;
  bytes: number;
  key: string;
};

export type LocalArchiveUsage = {
  maxBytes: number;
  usedBytes: number;
  traceBytes: number;
  logBytes: number;
  oldestDay: string | null;
};

export type LocalArchiveTrim =
  | { ok: false; reason: string }
  | {
      ok: true;
      maxBytes: number;
      keptBytes: number;
      deleted: number;
      deletedBytes: number;
      deletedDays: string[];
      errors: string[];
    };

const PAGE = 1000;

async function loadTable(table: Piece["table"], tenantId: string): Promise<Piece[]> {
  const admin = supabaseAdmin();
  const pieces: Piece[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await admin
      .from(table)
      .select("id, day, bytes, r2_key")
      .eq("tenant_id", tenantId)
      .order("day", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    for (const row of data ?? []) {
      pieces.push({
        table,
        id: row.id as string,
        day: row.day as string,
        bytes: Number(row.bytes ?? 0),
        key: row.r2_key as string,
      });
    }
    if (!data || data.length < PAGE) return pieces;
  }
}

async function loadPieces(tenantId: string): Promise<Piece[]> {
  const [traces, logs] = await Promise.all([
    loadTable("observability_archive_partitions", tenantId),
    loadTable("background_run_log_archives", tenantId),
  ]);
  return [...traces, ...logs];
}

/** How much the archives hold against the limit, for Settings → Data retention. */
export async function localArchiveUsage(tenantId: string): Promise<LocalArchiveUsage> {
  const pieces = await loadPieces(tenantId);
  let traceBytes = 0;
  let logBytes = 0;
  let oldestDay: string | null = null;
  for (const piece of pieces) {
    if (piece.table === "observability_archive_partitions") traceBytes += piece.bytes;
    else logBytes += piece.bytes;
    if (oldestDay === null || piece.day < oldestDay) oldestDay = piece.day;
  }
  return { maxBytes: localArchiveMaxBytes(), usedBytes: traceBytes + logBytes, traceBytes, logBytes, oldestDay };
}

/** The file store is on this machine: the only place this may delete from. */
function fileStoreIsOnThisMachine(): boolean {
  const endpoint = process.env.STORAGE_S3_ENDPOINT?.trim();
  if (!endpoint) return false;
  try {
    const host = new URL(endpoint).hostname;
    return host === "127.0.0.1" || host === "localhost" || host === "[::1]" || host === "::1";
  } catch {
    return false;
  }
}

export async function trimLocalArchives(): Promise<LocalArchiveTrim> {
  if (!isLocalEdition()) return { ok: false, reason: "not a local edition" };
  const target = localRuntimeTarget();
  if (!target) return { ok: false, reason: "the local agent computer is not configured" };
  if (!fileStoreIsOnThisMachine()) return { ok: false, reason: "the file store is not on this machine" };

  const { data: runtimeRow } = await supabaseAdmin()
    .from("workspace_runtimes")
    .select("runtime_provider")
    .eq("tenant_id", target.tenantId)
    .maybeSingle();
  // Before the owner creates the agent computer there is nothing archived.
  if (!runtimeRow) {
    return { ok: true, maxBytes: localArchiveMaxBytes(), keptBytes: 0, deleted: 0, deletedBytes: 0, deletedDays: [], errors: [] };
  }
  if (runtimeRow.runtime_provider !== "local") {
    return { ok: false, reason: "the agent computer's record is not a local one" };
  }

  const maxBytes = localArchiveMaxBytes();
  const pieces = await loadPieces(target.tenantId);
  const drop = piecesOverBudget(pieces, maxBytes);
  const total = pieces.reduce((sum, piece) => sum + piece.bytes, 0);

  const errors: string[] = [];
  const deletedDays = new Set<string>();
  let deleted = 0;
  let deletedBytes = 0;
  for (const piece of drop) {
    try {
      // The file first: a record with no file is found and removed by the
      // next run, a file with no record would stay on disk for good.
      await deleteObject(piece.key);
      const { error } = await supabaseAdmin().from(piece.table).delete().eq("id", piece.id);
      if (error) throw new Error(error.message);
      deleted += 1;
      deletedBytes += piece.bytes;
      deletedDays.add(piece.day);
    } catch (err) {
      errors.push(`${piece.day}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return {
    ok: true,
    maxBytes,
    keptBytes: total - deletedBytes,
    deleted,
    deletedBytes,
    deletedDays: [...deletedDays].sort(),
    errors,
  };
}
