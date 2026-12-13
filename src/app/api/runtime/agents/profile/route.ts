import { NextResponse, type NextRequest } from "next/server";

import { AGENT_SLUG_RE } from "@/lib/agents/ownership-stamp";
import { validateProfileHtml } from "@/lib/agents/profile-html";
import { stampAgentProfileHtml } from "@/lib/api/agent-profile";
import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * POST /api/runtime/agents/profile
 *
 * Runtime-only callback: when the admin agent passes `profileHtml` to
 * `agent_create` / `agent_update`, the runtime tool forwards it here so the
 * control plane stores it on the Supabase `agents` row (`profile_html` is a
 * control-plane-only column the runtime editor store never carries). See
 * docs/plans/agent-profile-html.md.
 *
 * Auth: per-tenant gateway secret (same guard as
 * `/api/runtime/agents/stamp-ownership`).
 *
 * Body: { tenantId, slug, profileHtml } — `profileHtml: null` clears the
 * stored profile. Rejects documents over the 64 KB cap with a clear error.
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    tenantId?: unknown;
    slug?: unknown;
    profileHtml?: unknown;
  } | null;
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "invalid body" }, { status: 400, headers: NO_STORE });
  }

  const tenantId = stringValue(body.tenantId);
  const slug = stringValue(body.slug);

  if (!tenantId) {
    return NextResponse.json({ error: "tenantId is required" }, { status: 400, headers: NO_STORE });
  }
  if (!(await isRuntimeRequestAuthorized(request, tenantId))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }
  if (!slug || !AGENT_SLUG_RE.test(slug)) {
    return NextResponse.json({ error: "slug is required" }, { status: 400, headers: NO_STORE });
  }

  const checked = validateProfileHtml(body.profileHtml);
  if (!checked.ok) {
    return NextResponse.json({ error: checked.error }, { status: 400, headers: NO_STORE });
  }

  const stamped = await stampAgentProfileHtml(tenantId, slug, checked.profileHtml);
  if (!stamped.ok) {
    console.error("[/api/runtime/agents/profile] stamp", stamped.error);
    return NextResponse.json({ error: stamped.error }, { status: 500, headers: NO_STORE });
  }

  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}
