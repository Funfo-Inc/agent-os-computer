import { NextResponse, type NextRequest } from "next/server";

import { canManageAgentAccessSync } from "@/lib/agents/edit-access";
import { notifyAgentMembersGranted } from "@/lib/agents/share-notifications";
import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import { scheduleAgentGroupSync } from "@/lib/api/group-membership";
import { onboardingAgentIsProtected } from "@/lib/feed/members";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * POST /api/runtime/agents/share
 *
 * Runtime-only callback behind the `agent_share` tool — the chat twin of the
 * Access tab's "share with specific people" list (`agent_members` grants).
 * Delta semantics (grant/revoke), unlike the tab's whole-list replace: a chat
 * request is "add Aki", and replaying the current list from a model is how
 * grants get silently dropped.
 *
 * Rules (same authority as the Access tab, re-checked HERE — the runtime's
 * tool gate is not trusted):
 *   - Only the agent's owner may share it (`canManageAgentAccessSync`). A
 *     workspace owner/admin is refused on another member's private agent —
 *     and every agent this route accepts is private, so here the rule reduces
 *     to the owner.
 *   - The agent must be PRIVATE. On a public agent everyone already has
 *     access; refusing (409) with guidance beats silently privatizing, which
 *     would yank access from the rest of the workspace as a side effect of an
 *     additive-looking request.
 *   - grant/revoke ids must be workspace members (invalid ids are rejected,
 *     not skipped — the model should learn the id was wrong).
 *   - The owner needs no grant; granting them is a no-op, revoking them is
 *     rejected (the owner always keeps access).
 *   - Newly granted members get the same notification as the Access tab.
 *   - Every grant written here is a 'runner' grant: it confers RUN access
 *     only. Config-edit rights ('editor') are deliberately not reachable from
 *     chat — an agent acting on a member's words, or on text it read in an
 *     inbox, must not be able to hand out the right to rewrite agents. That
 *     grant is a human action in the Access tab.
 *
 * Auth: per-tenant gateway secret.
 * Body: { tenantId, actingUserId, slug, grant?: string[], revoke?: string[] }
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    tenantId?: unknown;
    actingUserId?: unknown;
    slug?: unknown;
    grant?: unknown;
    revoke?: unknown;
  } | null;

  const tenantId = stringValue(body?.tenantId);
  const actingUserId = stringValue(body?.actingUserId);
  const slug = stringValue(body?.slug);
  const grant = idList(body?.grant);
  const revoke = idList(body?.revoke);

  if (!tenantId) {
    return NextResponse.json({ error: "tenantId is required" }, { status: 400, headers: NO_STORE });
  }
  if (!(await isRuntimeRequestAuthorized(request, tenantId))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }
  if (!actingUserId) {
    return NextResponse.json({ error: "actingUserId is required" }, { status: 400, headers: NO_STORE });
  }
  if (!slug) {
    return NextResponse.json({ error: "slug is required" }, { status: 400, headers: NO_STORE });
  }
  if (grant === null || revoke === null) {
    return NextResponse.json(
      { error: "grant/revoke must be arrays of user id strings" },
      { status: 400, headers: NO_STORE },
    );
  }
  if (grant.length === 0 && revoke.length === 0) {
    return NextResponse.json(
      { error: "pass at least one user id in grant or revoke" },
      { status: 400, headers: NO_STORE },
    );
  }

  const admin = supabaseAdmin();

  const { data: memberRow, error: memberError } = await admin
    .from("tenant_members")
    .select("role")
    .eq("tenant_id", tenantId)
    .eq("user_id", actingUserId)
    .maybeSingle();
  if (memberError) {
    return NextResponse.json({ error: memberError.message }, { status: 500, headers: NO_STORE });
  }
  const role = (memberRow?.role as string | undefined) ?? null;
  if (!role) {
    return NextResponse.json(
      { error: "actingUserId is not a member of this agent computer" },
      { status: 403, headers: NO_STORE },
    );
  }

  const { data: agent, error: agentError } = await admin
    .from("agents")
    .select("id, slug, name, owner_user_id, run_visibility")
    .eq("tenant_id", tenantId)
    .eq("slug", slug)
    .maybeSingle();
  if (agentError) {
    return NextResponse.json({ error: agentError.message }, { status: 500, headers: NO_STORE });
  }
  if (!agent) {
    return NextResponse.json(
      { error: `no control-plane record for agent '${slug}'` },
      { status: 404, headers: NO_STORE },
    );
  }

  // On a private agent this admits the owner only. Tenant administration
  // cannot override ownership. On a public agent it admits admins too, so
  // they reach the 409 below instead of a refusal.
  if (!canManageAgentAccessSync(agent, actingUserId, role as "owner" | "admin" | "member")) {
    return NextResponse.json(
      {
        error: `only the owner of agent '${slug}' may share it — ask its current owner to change access`,
      },
      { status: 403, headers: NO_STORE },
    );
  }

  const isAgentOwner = Boolean(agent.owner_user_id) && agent.owner_user_id === actingUserId;
  if ((agent.run_visibility ?? "public") !== "private") {
    return NextResponse.json(
      {
        error: isAgentOwner
          ? `agent '${slug}' is workspace-public — every member already has access. Make it private first (agent_update run_visibility: 'private'), then grant specific members.`
          : `agent '${slug}' is workspace-public — every member already has access. Only its owner can narrow that to specific members (make it private, then grant them); once private it is theirs to share.`,
      },
      { status: 409, headers: NO_STORE },
    );
  }

  if (revoke.includes(agent.owner_user_id ?? "")) {
    return NextResponse.json(
      { error: "the agent's owner always keeps access — remove the owner id from revoke" },
      { status: 400, headers: NO_STORE },
    );
  }

  // Every referenced id must be a workspace member.
  const referenced = [...new Set([...grant, ...revoke])];
  const { data: validRows, error: validError } = await admin
    .from("tenant_members")
    .select("user_id")
    .eq("tenant_id", tenantId)
    .in("user_id", referenced);
  if (validError) {
    return NextResponse.json({ error: validError.message }, { status: 500, headers: NO_STORE });
  }
  const validIds = new Set((validRows ?? []).map((row) => row.user_id as string));
  const invalid = referenced.filter((id) => !validIds.has(id));
  if (invalid.length > 0) {
    return NextResponse.json(
      { error: `not members of this agent computer: ${invalid.join(", ")}. Use member_list to resolve ids.` },
      { status: 400, headers: NO_STORE },
    );
  }

  const { data: existingRows, error: existingError } = await admin
    .from("agent_members")
    .select("user_id")
    .eq("agent_id", agent.id);
  if (existingError) {
    return NextResponse.json({ error: existingError.message }, { status: 500, headers: NO_STORE });
  }
  const existing = new Set((existingRows ?? []).map((row) => row.user_id as string));

  // Owner needs no grant; already-granted ids are no-ops.
  const toInsert = grant.filter((id) => !existing.has(id) && id !== agent.owner_user_id);
  const toDelete = revoke.filter((id) => existing.has(id));
  if (toInsert.length > 0 && await onboardingAgentIsProtected(admin, tenantId, agent.slug)) {
    return NextResponse.json({ error: "This agent keeps personal onboarding history private and cannot be shared. Create another agent to collaborate." }, { status: 409, headers: NO_STORE });
  }

  if (toInsert.length > 0) {
    // Always 'runner'. A chat tool hands out the right to USE an agent, never
    // the right to rewrite one — see the role note in the doc comment above.
    const { error: insertError } = await admin.from("agent_members").insert(
      toInsert.map((userId) => ({
        agent_id: agent.id,
        user_id: userId,
        tenant_id: tenantId,
        role: "runner" as const,
      })),
    );
    if (insertError) {
      return NextResponse.json({ error: insertError.message }, { status: 500, headers: NO_STORE });
    }
  }
  if (toDelete.length > 0) {
    const { error: deleteError } = await admin
      .from("agent_members")
      .delete()
      .eq("agent_id", agent.id)
      .in("user_id", toDelete);
    if (deleteError) {
      return NextResponse.json({ error: deleteError.message }, { status: 500, headers: NO_STORE });
    }
  }

  if (toInsert.length > 0) {
    await notifyAgentMembersGranted({
      admin,
      tenantId,
      agent: { id: agent.id, slug: agent.slug, name: agent.name },
      actorUserId: actingUserId,
      userIds: toInsert,
    });
  }

  const granted = [...existing].filter((id) => !toDelete.includes(id)).concat(toInsert);
  scheduleAgentGroupSync(tenantId, [agent.slug]);
  return NextResponse.json(
    { ok: true, granted_user_ids: granted, added: toInsert, removed: toDelete },
    { headers: NO_STORE },
  );
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

/** [] when absent; null when present but not a string array. */
function idList(value: unknown): string[] | null {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) return null;
  const out: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") return null;
    const trimmed = entry.trim();
    if (trimmed) out.push(trimmed);
  }
  return [...new Set(out)];
}
