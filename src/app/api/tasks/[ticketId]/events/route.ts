import { NextResponse, type NextRequest } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { discussionEventsResponse } from "@/lib/feed/turns/discussion-events";
import { ticketEventStream } from "@/lib/feed/turns/events-page";
import { supabaseAdmin } from "@/lib/supabase/server";
import { canAccessTicket } from "@/lib/tasks/access";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

type Params = { params: Promise<{ ticketId: string }> };

/**
 * Catch-up for a ticket's live discussion: every event after `after` on the
 * ticket's stream (private Broadcast topic `ticket:<id>`), in sequence order.
 * Same contract as a project's and a group's.
 */
export async function GET(request: NextRequest, { params }: Params) {
  const tenant = await currentTenant();
  if (!tenant.ok) return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  const { ticketId } = await params;
  const access = await canAccessTicket({
    admin: supabaseAdmin(),
    tenantId: tenant.tenantId,
    ticketId,
    userId: tenant.userId,
    role: tenant.role,
  }).catch(() => null);
  if (!access?.allowed) return NextResponse.json({ error: "ticket not found" }, { status: 404, headers: NO_STORE });
  return discussionEventsResponse({
    tenantId: tenant.tenantId,
    stream: ticketEventStream(ticketId),
    after: request.nextUrl.searchParams.get("after"),
  });
}
