import { NextResponse, type NextRequest } from "next/server";

import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import { getReadableObject } from "@/lib/drive/objects";
import { presignGet } from "@/lib/r2/client";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;
const PRESIGN_EXPIRES_IN_SECONDS = 60 * 60;

/**
 * POST /api/runtime/drive/download
 *
 * Runtime-only counterpart of GET /api/drive/objects/[objectId]/download.
 * The runtime calls this from the `drive_download` tool to resolve a Drive
 * object the ACTING USER may read into a presigned R2 GET URL; the bytes then
 * go directly from R2 to the runtime, so Next.js never sees them (same
 * reasoning as /api/runtime/drive/init on the upload side).
 *
 * Authorization is two-layered, mirroring the human download route: the
 * gateway secret proves the calling runtime, and read access is evaluated for
 * the acting user with the exact same helper the Drive UI uses
 * (`getReadableObject`: own tree and explicitly shared subtrees) — an agent can never fetch a file the person driving it could not
 * download themselves.
 *
 * Body: { tenantId: string, objectId: string, actingUserId: string }
 * Response: { object: {...}, downloadUrl: string, downloadUrlExpiresAt: string }
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    tenantId?: unknown;
    objectId?: unknown;
    actingUserId?: unknown;
    agentSlug?: unknown;
  } | null;
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "invalid body" }, { status: 400, headers: NO_STORE });
  }

  const tenantId = stringValue(body.tenantId);
  const objectId = stringValue(body.objectId);
  const actingUserId = stringValue(body.actingUserId);
  if (!tenantId || !objectId || !actingUserId) {
    return NextResponse.json(
      { error: "tenantId, objectId, and actingUserId are required" },
      { status: 400, headers: NO_STORE },
    );
  }
  if (!(await isRuntimeRequestAuthorized(request, tenantId))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }

  // Membership is required; roles never grant access to another member's files.
  const admin = supabaseAdmin();
  const membership = await admin
    .from("tenant_members")
    .select("role")
    .eq("tenant_id", tenantId)
    .eq("user_id", actingUserId)
    .maybeSingle<{ role: "owner" | "admin" | "member" }>();
  if (membership.error) {
    return NextResponse.json(
      { error: membership.error.message },
      { status: 500, headers: NO_STORE },
    );
  }
  if (!membership.data) {
    return NextResponse.json(
      { error: "actingUserId is not a member of tenantId" },
      { status: 403, headers: NO_STORE },
    );
  }

  const row = await getReadableObject(tenantId, actingUserId, objectId);
  if (!row) {
    // Unreadable and nonexistent are deliberately the same answer, exactly
    // like the human route — existence of another member's private file must
    // not leak through an agent.
    return NextResponse.json({ error: "object not found" }, { status: 404, headers: NO_STORE });
  }
  if (row.onboarding_id) {
    const agentSlug = stringValue(body.agentSlug);
    if (!agentSlug || !row.onboarding_agent_slugs?.includes(agentSlug)) {
      return NextResponse.json({ error: "object not found" }, { status: 404, headers: NO_STORE });
    }
    const { data: agent } = await admin.from("agents").select("id, owner_user_id, run_visibility, status")
      .eq("tenant_id", tenantId).eq("slug", agentSlug).maybeSingle();
    if (!agent || agent.owner_user_id !== row.owner_user_id || agent.run_visibility !== "private" || agent.status !== "active") {
      return NextResponse.json({ error: "object not found" }, { status: 404, headers: NO_STORE });
    }
    const { count, error: grantError } = await admin.from("agent_members").select("user_id", { count: "exact", head: true })
      .eq("agent_id", agent.id).neq("user_id", row.owner_user_id!);
    if (grantError || count !== 0) return NextResponse.json({ error: "object not found" }, { status: 404, headers: NO_STORE });
  }
  if (row.kind !== "file") {
    return NextResponse.json(
      { error: "folders are not downloadable" },
      { status: 400, headers: NO_STORE },
    );
  }
  if (row.status !== "ready" || !row.r2_key) {
    return NextResponse.json(
      { error: "object is not ready" },
      { status: 409, headers: NO_STORE },
    );
  }

  const downloadUrl = await presignGet(row.r2_key, {
    expiresIn: PRESIGN_EXPIRES_IN_SECONDS,
    downloadFilename: row.filename,
  });
  return NextResponse.json(
    {
      object: {
        id: row.id,
        filename: row.filename,
        mime_type: row.mime_type,
        size_bytes: row.size_bytes,
      },
      downloadUrl,
      downloadUrlExpiresAt: new Date(Date.now() + PRESIGN_EXPIRES_IN_SECONDS * 1000).toISOString(),
    },
    { headers: NO_STORE },
  );
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}
