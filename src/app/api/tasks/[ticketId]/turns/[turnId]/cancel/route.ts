import { NextResponse } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { loadTurnAt, stopTurnResponse, turnNotFound } from "@/lib/feed/turns/actions";
import { supabaseAdmin } from "@/lib/supabase/server";
import { canAccessTicket } from "@/lib/tasks/access";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

type Params = { params: Promise<{ ticketId: string; turnId: string }> };

/** Stop on a live card in a ticket's discussion (lib/feed/turns/actions.ts has the rules). */
export async function POST(_request: Request, { params }: Params) {
  const tenant = await currentTenant();
  if (!tenant.ok) return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  const { ticketId, turnId } = await params;

  const admin = supabaseAdmin();
  const access = await canAccessTicket({
    admin,
    tenantId: tenant.tenantId,
    ticketId,
    userId: tenant.userId,
    role: tenant.role,
  }).catch(() => null);
  if (!access?.allowed) return NextResponse.json({ error: "ticket not found" }, { status: 404, headers: NO_STORE });
  const turn = await loadTurnAt(admin, tenant.tenantId, { surface: "ticket", ticketId }, turnId);
  if (!turn) return turnNotFound();
  return stopTurnResponse(admin, {
    tenantId: tenant.tenantId,
    userId: tenant.userId,
    isAdmin: tenant.role === "owner" || tenant.role === "admin",
    turn,
  });
}
