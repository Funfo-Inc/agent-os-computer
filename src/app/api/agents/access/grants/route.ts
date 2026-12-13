import { NextResponse } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * GET /api/agents/access/grants
 *
 * Who a private agent has been shared with, workspace-wide: the explicit
 * `agent_members` grants keyed by agent slug. The org chart draws a borrowed
 * (dotted) card in each grantee's lane from this — a targeted share is a
 * standing relationship, visible before anyone has run the agent, unlike the
 * usage signal in `/api/agents/recent-users`.
 *
 * Any workspace member may read it, matching the table's own RLS policy ("so
 * the UI can show who an agent is shared with") and the member roster route
 * next to this one. The owner's own row is excluded where present — a lane
 * never borrows what it owns.
 *
 * Response: `{ grants: { [slug]: string[] } }`.
 */
export async function GET() {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }

  const admin = supabaseAdmin();
  const { data, error } = await admin
    .from("agent_members")
    .select("user_id, agents!inner ( slug, owner_user_id )")
    .eq("tenant_id", tenant.tenantId);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  }

  const bySlug = new Map<string, Set<string>>();
  for (const row of data ?? []) {
    const agent = Array.isArray(row.agents) ? row.agents[0] : row.agents;
    const slug = agent?.slug;
    if (!slug || !row.user_id) continue;
    if (agent?.owner_user_id === row.user_id) continue;
    const users = bySlug.get(slug) ?? new Set<string>();
    users.add(row.user_id);
    bySlug.set(slug, users);
  }

  const grants: Record<string, string[]> = {};
  for (const [slug, users] of bySlug) grants[slug] = [...users];

  return NextResponse.json({ grants }, { headers: NO_STORE });
}
