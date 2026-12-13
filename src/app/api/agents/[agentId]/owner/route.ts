import { NextResponse, type NextRequest } from "next/server";

import { canTransferAgentOwnershipSync } from "@/lib/agents/edit-access";
import { notifyAgentOwnerChanged } from "@/lib/agents/share-notifications";
import { currentTenant } from "@/lib/api/current-tenant";
import { purgeAgentBrowserCredentials } from "@/lib/connections/browser-credentials";
import { forgetAgentSharedKeyAccess } from "@/lib/connections/shared-key-access";
import { scheduleAgentGroupSync } from "@/lib/api/group-membership";
import { onboardingAgentIsProtected } from "@/lib/feed/members";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

type Params = { params: Promise<{ agentId: string }> };

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type AgentOwnerRow = {
  id: string;
  slug: string;
  name: string | null;
  owner_user_id: string | null;
  run_visibility: string | null;
};

async function resolveAgent(tenantId: string, idOrSlug: string): Promise<AgentOwnerRow | null> {
  let query = supabaseAdmin()
    .from("agents")
    .select("id, slug, name, owner_user_id, run_visibility")
    .eq("tenant_id", tenantId);
  query = UUID_RE.test(idOrSlug) ? query.eq("id", idOrSlug) : query.eq("slug", idOrSlug);
  const { data } = await query.maybeSingle<AgentOwnerRow>();
  return data ?? null;
}

/**
 * PUT /api/agents/[agentId]/owner — reassign an agent to another member.
 *
 * This is the core "give an agent to a teammate" primitive; "build for member"
 * is just create-then-assign on top of it. Body: `{ ownerUserId }`.
 *
 * Guard: only the agent's CURRENT owner may transfer it. Tenant owner/admin
 * roles and collaborator grants never confer this right. `ownerUserId` must
 * be a real `tenant_members` row.
 *
 * Effect, in order: delete the agent's saved website sign-ins (they are the
 * outgoing owner's, `canAccessAgentSignIns`), set `owner_user_id =
 * ownerUserId` + `run_visibility = 'private'` and switch "Share chat history"
 * off, then retain the PREVIOUS owner
 * as a collaborator in
 * `agent_members` (unless they are the recipient) so a builder who hands off an
 * agent can still run/edit it.
 */
export async function PUT(request: NextRequest, { params }: Params) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }
  const { agentId } = await params;
  const agent = await resolveAgent(tenant.tenantId, agentId);
  if (!agent) {
    return NextResponse.json({ error: "agent not found" }, { status: 404, headers: NO_STORE });
  }

  if (!canTransferAgentOwnershipSync(agent, tenant.userId)) {
    return NextResponse.json(
      { error: "Only the current agent owner can transfer ownership." },
      { status: 403, headers: NO_STORE },
    );
  }

  const body = (await request.json().catch(() => null)) as { ownerUserId?: unknown } | null;
  const ownerUserId =
    body && typeof body.ownerUserId === "string" && body.ownerUserId.trim().length > 0
      ? body.ownerUserId.trim()
      : null;
  if (!ownerUserId) {
    return NextResponse.json({ error: "ownerUserId is required" }, { status: 400, headers: NO_STORE });
  }

  const admin = supabaseAdmin();
  if (ownerUserId !== agent.owner_user_id && await onboardingAgentIsProtected(admin, tenant.tenantId, agent.slug)) {
    return NextResponse.json({ error: "This agent keeps your personal onboarding history private and cannot be transferred." }, { status: 409, headers: NO_STORE });
  }

  // The recipient must be a member of this workspace.
  const { data: member } = await admin
    .from("tenant_members")
    .select("user_id")
    .eq("tenant_id", tenant.tenantId)
    .eq("user_id", ownerUserId)
    .maybeSingle();
  if (!member) {
    return NextResponse.json(
      { error: "ownerUserId is not a member of this agent computer" },
      { status: 400, headers: NO_STORE },
    );
  }

  const agentName = agent.name ?? agent.slug;
  const previousOwner = agent.owner_user_id;
  if (previousOwner === ownerUserId) {
    return NextResponse.json(
      { ok: true, ownerUserId, collaboratorAdded: null, noop: true },
      { headers: NO_STORE },
    );
  }

  // Saved website sign-ins stay with the person who saved them: they are
  // removed, not handed over, and a failed removal stops the transfer rather
  // than give the new owner an agent that can type someone else's password.
  try {
    await purgeAgentBrowserCredentials({ tenantId: tenant.tenantId, agentSlug: agent.slug });
    // Approval for a shared key was given to this agent and its owner.
    await forgetAgentSharedKeyAccess({ tenantId: tenant.tenantId, agentSlug: agent.slug });
  } catch (err) {
    console.error(`[/api/agents/${agentId}/owner] sign-in purge`, err);
    return NextResponse.json(
      { error: "Could not remove this agent's saved sign-ins, so ownership was not transferred. Try again." },
      { status: 502, headers: NO_STORE },
    );
  }

  // Check ownership again in the write: a request started before another
  // transfer must not let the outgoing owner overwrite the new owner's choice.
  const { data: transferred, error: transferError } = await admin
    .from("agents")
    // "Share chat history" ends with the hand-off: the notice people saw
    // named the previous owner, so the new one must switch it on again, and
    // then reads only chats that start after that.
    .update({ owner_user_id: ownerUserId, run_visibility: "private", chat_history_shared_at: null })
    .eq("tenant_id", tenant.tenantId)
    .eq("id", agent.id)
    .eq("owner_user_id", tenant.userId)
    .select("id")
    .maybeSingle();
  if (transferError) {
    return NextResponse.json({ error: transferError.message }, { status: 500, headers: NO_STORE });
  }
  if (!transferred) {
    return NextResponse.json(
      { error: "Only the current agent owner can transfer ownership." },
      { status: 403, headers: NO_STORE },
    );
  }

  // Retain the previous owner as an 'editor' collaborator so a hand-off doesn't
  // lock the builder out. This is the one path that grants edit rights without
  // a role picker, and deliberately so: they had full edit a moment ago, and
  // demoting them to a run-only grant would make every hand-off a silent
  // capability loss. An existing run grant is upgraded rather than ignored.
  // Skipped when there was no previous owner.
  let collaboratorAdded: string | null = null;
  if (previousOwner) {
    const { error: grantError } = await admin
      .from("agent_members")
      .upsert(
        {
          agent_id: agent.id,
          user_id: previousOwner,
          tenant_id: tenant.tenantId,
          role: "editor" as const,
        },
        { onConflict: "agent_id,user_id" },
      );
    if (grantError) {
      return NextResponse.json({ error: grantError.message }, { status: 500, headers: NO_STORE });
    }
    collaboratorAdded = previousOwner;
  }

  // Both members should hear about a successful ownership transfer.
  scheduleAgentGroupSync(tenant.tenantId, [agent.slug]);
  await notifyAgentOwnerChanged({
    admin,
    tenantId: tenant.tenantId,
    agent: { id: agent.id, slug: agent.slug, name: agentName },
    actorUserId: tenant.userId,
    newOwnerUserId: ownerUserId,
    previousOwnerUserId: previousOwner,
  });

  return NextResponse.json(
    { ok: true, ownerUserId, collaboratorAdded },
    { headers: NO_STORE },
  );
}
