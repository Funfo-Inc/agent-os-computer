import { NextResponse } from "next/server";

import { agentRefFilter } from "@/lib/agents/agent-ref";
import { canRunAgent } from "@/lib/agents/run-access";
import { currentTenant } from "@/lib/api/current-tenant";
import {
  drivesClaudeCode,
  menuClaudeCodeCommands,
  type ClaudeCodeCommand,
  type ReportedClaudeCodeCommand,
} from "@/lib/chat/claude-code-commands";
import { isRuntimeAsleepResponse, tenantRuntimeFetch } from "@/lib/runtime/client";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

type AgentRow = {
  id: string;
  slug: string;
  run_visibility: string | null;
  owner_user_id: string | null;
  tool_names: string[] | null;
};

/**
 * What the composer's `/` menu shows of Claude Code's own commands for an
 * agent that drives the `claude` CLI (`src/lib/chat/claude-code-commands.ts`).
 *
 * - `commands`: the list, or null when it could not be read this time. The
 *   menu then keeps the list it had.
 * - `asleep`: the agent computer is asleep. Looking at a chat never wakes it;
 *   sending the message does.
 * - `installed: false`: Claude Code is not on the agent computer yet.
 *
 * Run access is the bar, as for sending the agent a message: the names and
 * descriptions are the agent's skills, which anyone who can run it may use.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ agentId: string }> }): Promise<Response> {
  const tenant = await currentTenant();
  if (!tenant.ok) return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  const { agentId } = await params;
  const { data: agent } = await supabaseAdmin()
    .from("agents")
    .select("id, slug, run_visibility, owner_user_id, tool_names")
    .eq("tenant_id", tenant.tenantId)
    .or(agentRefFilter(agentId))
    .maybeSingle<AgentRow>();
  if (!agent) return NextResponse.json({ error: "agent not found" }, { status: 404, headers: NO_STORE });
  const allowed = await canRunAgent({
    agentId: agent.id,
    runVisibility: agent.run_visibility,
    ownerUserId: agent.owner_user_id,
    userId: tenant.userId,
    tenantId: tenant.tenantId,
    callerRole: tenant.role,
  });
  if (!allowed) {
    return NextResponse.json({ error: "you don't have access to run this agent" }, { status: 403, headers: NO_STORE });
  }
  if (!drivesClaudeCode(agent)) {
    return NextResponse.json({ commands: [] satisfies ClaudeCodeCommand[] }, { headers: NO_STORE });
  }

  try {
    const { response } = await tenantRuntimeFetch(tenant.tenantId, "/admin/claude-code/commands", {
      method: "POST",
      body: JSON.stringify({ agentSlug: agent.slug }),
      passive: true,
    });
    if (isRuntimeAsleepResponse(response)) {
      return NextResponse.json({ commands: null, asleep: true }, { headers: NO_STORE });
    }
    // An agent computer older than this endpoint answers 404: no list, and
    // nothing for the person to do about it in a chat.
    if (!response.ok) {
      const payload = (await response.json().catch(() => ({}))) as { error?: unknown };
      if (response.status !== 404) {
        console.warn(
          `[claude-code-commands] tenant=${tenant.tenantId} agent=${agent.slug} status=${response.status}:`,
          typeof payload.error === "string" ? payload.error : "",
        );
      }
      return NextResponse.json({ commands: null }, { headers: NO_STORE });
    }
    const payload = (await response.json().catch(() => null)) as {
      installed?: unknown;
      commands?: unknown;
    } | null;
    const reported = Array.isArray(payload?.commands) ? (payload.commands as ReportedClaudeCodeCommand[]) : [];
    return NextResponse.json(
      {
        installed: payload?.installed !== false,
        commands: menuClaudeCodeCommands(
          reported.filter(
            (command) => command && typeof command.name === "string" && typeof command.description === "string",
          ),
        ),
      },
      { headers: NO_STORE },
    );
  } catch (err) {
    console.warn(
      `[claude-code-commands] tenant=${tenant.tenantId} agent=${agent.slug} failed:`,
      err instanceof Error ? err.message : err,
    );
    return NextResponse.json({ commands: null }, { headers: NO_STORE });
  }
}
