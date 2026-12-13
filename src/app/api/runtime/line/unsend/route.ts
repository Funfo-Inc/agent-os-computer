import { NextResponse, type NextRequest } from "next/server";

import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import { deleteObject as r2Delete } from "@/lib/r2/client";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * POST /api/runtime/line/unsend
 *
 * Runtime-only callback from `apps/mastra-runtime/src/line-unsend.ts`: someone
 * unsent a LINE message that carried a photo or file, and LINE asks the bot to
 * make it unviewable. The runtime deletes its own saved file and the memory
 * message; this deletes the Drive copy it registered at the time
 * (`reserveChannelInboundFile`), permanently, R2 object included.
 *
 * The row must be inbound channel media owned by the calling agent, so a
 * runtime can only take back what its own channel put in Drive.
 *
 * Auth: per-tenant gateway secret, same guard as the other runtime callbacks.
 *
 * Body: { tenantId, agentSlug, objectId }
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    tenantId?: unknown;
    agentSlug?: unknown;
    objectId?: unknown;
  } | null;
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "invalid body" }, { status: 400, headers: NO_STORE });
  }

  const tenantId = stringValue(body.tenantId);
  if (!tenantId) {
    return NextResponse.json({ error: "tenantId is required" }, { status: 400, headers: NO_STORE });
  }
  if (!(await isRuntimeRequestAuthorized(request, tenantId))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }

  const agentSlug = stringValue(body.agentSlug);
  const objectId = stringValue(body.objectId);
  if (!agentSlug || !objectId || !UUID_RE.test(objectId)) {
    return NextResponse.json(
      { error: "agentSlug and objectId are required" },
      { status: 400, headers: NO_STORE },
    );
  }

  const admin = supabaseAdmin();

  const { data: agent } = await admin
    .from("agents")
    .select("id")
    .eq("tenant_id", tenantId)
    .eq("slug", agentSlug)
    .maybeSingle<{ id: string }>();
  if (!agent) {
    return NextResponse.json({ error: "agent not found" }, { status: 404, headers: NO_STORE });
  }

  const { data: row, error: rowError } = await admin
    .from("drive_objects")
    .select("id, kind, origin, owner_agent_id, r2_key")
    .eq("tenant_id", tenantId)
    .eq("id", objectId)
    .maybeSingle<{
      id: string;
      kind: string;
      origin: string | null;
      owner_agent_id: string | null;
      r2_key: string | null;
    }>();
  if (rowError) {
    console.error("[/api/runtime/line/unsend] lookup", rowError);
    return NextResponse.json({ error: rowError.message }, { status: 500, headers: NO_STORE });
  }
  if (!row) {
    // Already gone (deleted by hand, or a repeat of this call): nothing to do.
    return NextResponse.json({ ok: true, deleted: false }, { headers: NO_STORE });
  }
  if (row.kind !== "file" || row.origin !== "channel_inbound" || row.owner_agent_id !== agent.id) {
    return NextResponse.json(
      { error: "not this agent's channel media" },
      { status: 403, headers: NO_STORE },
    );
  }

  // A row whose upload never finished has a key with nothing behind it yet;
  // deleting a missing object is a no-op.
  if (row.r2_key) {
    try {
      await r2Delete(row.r2_key);
    } catch (err) {
      // Best-effort, as in the Drive DELETE route: the row is what makes the
      // file reachable, and a dangling R2 object is reclaimable later.
      console.warn("[/api/runtime/line/unsend] R2 delete failed (continuing)", err);
    }
  }

  const { error: deleteError } = await admin
    .from("drive_objects")
    .delete()
    .eq("tenant_id", tenantId)
    .eq("id", row.id);
  if (deleteError) {
    console.error("[/api/runtime/line/unsend] delete", deleteError);
    return NextResponse.json({ error: deleteError.message }, { status: 500, headers: NO_STORE });
  }

  return NextResponse.json({ ok: true, deleted: true }, { headers: NO_STORE });
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}
