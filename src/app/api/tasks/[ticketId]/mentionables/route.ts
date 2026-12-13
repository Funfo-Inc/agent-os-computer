import { NextResponse, type NextRequest } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { supabaseAdmin } from "@/lib/supabase/server";
import { canAccessTicket } from "@/lib/tasks/access";
import {
  loadTicketAgentRunAccess,
  loadTicketDirectory,
  runnableTicketAgents,
} from "@/lib/tasks/ticket-directory";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * Who can be `@`-mentioned in this ticket's discussion: the people who can
 * already open the ticket, and the agents this caller is allowed to run.
 *
 * Mentioning an agent starts an unattended run of it, so the composer must not
 * suggest one the reader has no run access to — the same gate `POST /api/tasks`
 * applies before assigning a ticket to an agent.
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ ticketId: string }> },
) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }

  const { ticketId } = await params;
  const admin = supabaseAdmin();
  const access = await canAccessTicket({
    admin,
    tenantId: tenant.tenantId,
    ticketId,
    userId: tenant.userId,
    role: tenant.role,
  }).catch(() => null);
  if (!access?.allowed) {
    return NextResponse.json({ error: "ticket not found" }, { status: 404, headers: NO_STORE });
  }

  try {
    const [directory, runAccess] = await Promise.all([
      loadTicketDirectory(admin, tenant.tenantId, ticketId),
      loadTicketAgentRunAccess(admin, tenant.tenantId, tenant.userId),
    ]);
    const agents = runnableTicketAgents(
      directory.agents,
      tenant.userId,
      tenant.role,
      runAccess.grants,
      runAccess.runFields,
    );
    // `callerUserId` rides along so the message list can highlight mentions of
    // the reader without a second round-trip.
    return NextResponse.json(
      { people: directory.people, agents, callerUserId: tenant.userId },
      { headers: NO_STORE },
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "failed to load mentionables" },
      { status: 500, headers: NO_STORE },
    );
  }
}
