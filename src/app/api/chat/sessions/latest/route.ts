import { NextResponse, type NextRequest } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { latestSurfaceSession } from "@/lib/chat/latest-surface-session";
import { parseChatSurface } from "@/lib/chat/chat-surface";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;
const AGENT_SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,62}$/i;

/**
 * GET /api/chat/sessions/latest?agent=<slug>&surface=<surface>
 *
 * The caller's most recent conversation with `agent` sent from `surface`
 * (`chat-surface.ts`) — how the Projects dock reopens its Project Manager
 * thread after a reload instead of starting an empty one. Read off the turns'
 * run rows, which `POST /api/chat` tags with the surface; only a thread the
 * caller still owns, outside the channel mirrors, qualifies.
 *
 * Answers `{ sessionId: string | null }`; null means start a new thread.
 */
export async function GET(request: NextRequest): Promise<Response> {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }
  const url = new URL(request.url);
  const slug = url.searchParams.get("agent") ?? "";
  const surface = parseChatSurface(url.searchParams.get("surface"));
  if (!AGENT_SLUG_RE.test(slug) || !surface) {
    return NextResponse.json({ error: "agent and surface are required" }, { status: 400, headers: NO_STORE });
  }

  const admin = supabaseAdmin();
  const { data: agent, error: agentError } = await admin
    .from("agents")
    .select("id")
    .eq("tenant_id", tenant.tenantId)
    .eq("slug", slug)
    .maybeSingle();
  if (agentError) {
    return NextResponse.json({ error: agentError.message }, { status: 500, headers: NO_STORE });
  }
  if (!agent) return NextResponse.json({ sessionId: null }, { headers: NO_STORE });

  const { data, error } = await latestSurfaceSession(admin, tenant, agent.id, surface);
  if (error) return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  return NextResponse.json({ sessionId: data?.session_id ?? null }, { headers: NO_STORE });
}
