import { NextResponse, type NextRequest } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { supabaseAdmin } from "@/lib/supabase/server";
import { canAccessTicket } from "@/lib/tasks/access";
import { runTaskTicketNow } from "@/lib/tasks/run-due-agent-tickets";
import { canRunAgentById } from "@/lib/agents/run-access";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 800;

const NO_STORE = { "Cache-Control": "no-store" } as const;

export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ ticketId: string }> },
) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }

  const { ticketId } = await params;
  const admin = supabaseAdmin();
  try {
    const access = await canAccessTicket({
      admin,
      tenantId: tenant.tenantId,
      ticketId,
      userId: tenant.userId,
      role: tenant.role,
    });
    if (!access.allowed) {
      return NextResponse.json(
        { error: "ticket not found" },
        { status: 404, headers: NO_STORE },
      );
    }

    // Running the task runs its agent with the task's text as the prompt.
    // Creating and assigning a task both require run access to the agent;
    // "run now" did not, so a person merely assigned to a task alongside
    // someone's private agent could run that agent.
    const { data: ticket } = await admin
      .from("task_tickets")
      .select("assignee_agent_id")
      .eq("tenant_id", tenant.tenantId)
      .eq("id", ticketId)
      .maybeSingle<{ assignee_agent_id: string | null }>();
    if (
      ticket?.assignee_agent_id &&
      !(await canRunAgentById(tenant.tenantId, ticket.assignee_agent_id, tenant.userId, tenant.role))
    ) {
      return NextResponse.json(
        { error: "you don't have access to run this task's agent" },
        { status: 403, headers: NO_STORE },
      );
    }

    const result = await runTaskTicketNow({
      tenantId: tenant.tenantId,
      ticketId,
      userId: tenant.userId,
    });
    return NextResponse.json(
      { ok: result.ok, result },
      { status: result.ok ? 202 : 409, headers: NO_STORE },
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json(
      { ok: false, error: message.slice(0, 600) },
      { status: 500, headers: NO_STORE },
    );
  }
}
