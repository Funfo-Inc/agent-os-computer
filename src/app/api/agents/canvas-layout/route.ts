import { NextResponse, type NextRequest } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

// Generous ceiling on distinct cards — an org chart has one card per member +
// per agent, so real workspaces sit far below this. Guards against a runaway
// client filling the jsonb column.
const MAX_CARDS = 500;

// What the map holds is the client's business (`lane-order.ts`): today the
// order of each person's agent cards, as `rank:<card key>` → `{ x: rank, y: 0 }`.
// Rows saved before cards were reordered hold free positions under bare card
// keys; the chart ignores those and its next save replaces them. The column
// keeps its first name, `offsets`.
type Offsets = Record<string, { x: number; y: number }>;

/** Validate a client-supplied offsets map; null = reject the payload. */
function sanitizeOffsets(value: unknown): Offsets | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length > MAX_CARDS) return null;
  const out: Offsets = {};
  for (const [key, v] of entries) {
    const o = v as { x?: unknown; y?: unknown } | null;
    if (
      typeof o?.x !== "number" ||
      typeof o?.y !== "number" ||
      !Number.isFinite(o.x) ||
      !Number.isFinite(o.y)
    ) {
      return null;
    }
    out[key] = { x: o.x, y: o.y };
  }
  return out;
}

/**
 * GET /api/agents/canvas-layout
 * The caller's own org-chart card order for the active workspace.
 * Always returns an offsets map ({} when nothing is saved).
 */
export async function GET() {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }
  const { data, error } = await supabaseAdmin()
    .from("org_chart_layouts")
    .select("offsets")
    .eq("tenant_id", tenant.tenantId)
    .eq("user_id", tenant.userId)
    .maybeSingle<{ offsets: unknown }>();
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  }
  return NextResponse.json(
    { offsets: sanitizeOffsets(data?.offsets) ?? {} },
    { headers: NO_STORE },
  );
}

/**
 * PUT /api/agents/canvas-layout
 * Replace the caller's own card order for the active workspace. An empty map
 * deletes the row (back to the default order). Any member; only ever touches
 * the caller's row, so one user's order never affects another's.
 */
export async function PUT(request: NextRequest) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }

  const body = (await request.json().catch(() => null)) as { offsets?: unknown } | null;
  const offsets = sanitizeOffsets(body?.offsets);
  if (!offsets) {
    return NextResponse.json(
      { error: "offsets must be a map of {x, y} numbers" },
      { status: 400, headers: NO_STORE },
    );
  }

  const admin = supabaseAdmin();
  if (Object.keys(offsets).length === 0) {
    const { error } = await admin
      .from("org_chart_layouts")
      .delete()
      .eq("tenant_id", tenant.tenantId)
      .eq("user_id", tenant.userId);
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
    }
    return NextResponse.json({ ok: true, offsets: {} }, { headers: NO_STORE });
  }

  const { error } = await admin.from("org_chart_layouts").upsert(
    {
      tenant_id: tenant.tenantId,
      user_id: tenant.userId,
      offsets,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "tenant_id,user_id" },
  );
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  }
  return NextResponse.json({ ok: true, offsets }, { headers: NO_STORE });
}
