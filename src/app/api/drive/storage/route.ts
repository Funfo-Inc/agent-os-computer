import { NextResponse } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { loadCloudStorage } from "@/lib/storage/cloud-usage";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

type Bucket = "documents" | "images" | "video" | "audio" | "code" | "data" | "other";

/**
 * Map a MIME type to one of the broad UI buckets. Unknown / missing
 * mime types fall through to "other".
 */
function bucketForMime(mime: string | null): Bucket {
  if (!mime) return "other";
  const lower = mime.toLowerCase();
  if (lower.startsWith("image/")) return "images";
  if (lower.startsWith("video/")) return "video";
  if (lower.startsWith("audio/")) return "audio";
  if (lower.startsWith("text/")) {
    if (
      lower.startsWith("text/x-") ||
      lower === "text/javascript" ||
      lower === "text/css" ||
      lower === "text/html"
    ) {
      return "code";
    }
    return "documents";
  }
  if (
    lower === "application/json" ||
    lower === "application/xml" ||
    lower === "application/sql" ||
    lower.startsWith("application/x-typescript") ||
    lower.startsWith("application/x-python") ||
    lower.startsWith("application/javascript")
  ) {
    return "code";
  }
  if (lower === "application/pdf" || lower.startsWith("application/vnd.openxmlformats")) {
    return "documents";
  }
  if (
    lower === "application/zip" ||
    lower === "application/gzip" ||
    lower === "application/x-tar" ||
    lower === "application/octet-stream" ||
    lower === "application/parquet"
  ) {
    return "data";
  }
  return "other";
}

/**
 * GET /api/drive/storage
 *
 * Returns tenant-wide physical cloud usage and its configured allowance,
 * alongside the caller's active Drive files grouped by MIME type.
 * The allowance is a soft cap; upload enforcement is still deferred.
 */
export async function GET() {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }

  const cloud = await loadCloudStorage(tenant.tenantId);
  const data: { mime_type: string | null; size_bytes: number | null }[] = [];
  for (let offset = 0;; offset += 500) {
    const { data: page, error } = await supabaseAdmin()
      .from("drive_objects")
      .select("id, mime_type, size_bytes")
      .eq("tenant_id", tenant.tenantId)
      .eq("owner_user_id", tenant.userId)
      .eq("kind", "file")
      .eq("status", "ready")
      .is("trashed_at", null)
      .order("id")
      .range(offset, offset + 499);
    if (error) return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
    data.push(...page ?? []);
    if ((page?.length ?? 0) < 500) break;
  }

  const byKind: Record<Bucket, number> = {
    documents: 0,
    images: 0,
    video: 0,
    audio: 0,
    code: 0,
    data: 0,
    other: 0,
  };
  let usedBytes = 0;
  let fileCount = 0;
  for (const row of data ?? []) {
    const size = typeof row.size_bytes === "number" ? row.size_bytes : 0;
    usedBytes += size;
    fileCount += 1;
    byKind[bucketForMime(row.mime_type)] += size;
  }

  return NextResponse.json(
    {
      usedBytes,
      capBytes: cloud.capGb * 1024 ** 3,
      cloud,
      fileCount,
      byKind,
    },
    { headers: NO_STORE },
  );
}
