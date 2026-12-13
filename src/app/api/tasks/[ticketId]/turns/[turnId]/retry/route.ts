import { NextResponse } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { canRetryTicketTurn, loadTurnAt, retryTurnResponse, turnNotFound } from "@/lib/feed/turns/actions";
import { supabaseAdmin } from "@/lib/supabase/server";
import { canAccessTicket } from "@/lib/tasks/access";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

type Params = { params: Promise<{ ticketId: string; turnId: string }> };

/**
 * Retry on a live card that didn't finish, in a ticket's discussion. Takes
 * what a new mention there would (the comments route's gate);
 * lib/feed/turns/actions.ts has the rest.
 */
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
  return retryTurnResponse(admin, {
    tenantId: tenant.tenantId,
    userId: tenant.userId,
    turn,
    allowed: await canRetryTicketTurn(
      admin,
      { tenantId: tenant.tenantId, userId: tenant.userId, role: tenant.role },
      ticketId,
      turn,
    ),
  });
}
