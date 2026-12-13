import { NextResponse, type NextRequest } from "next/server";

import { canManageAgentAccessSync } from "@/lib/agents/edit-access";
import { notifyAgentSharedWithWorkspace } from "@/lib/agents/share-notifications";
import { scheduleAgentGroupSync } from "@/lib/api/group-membership";
import { onboardingAgentIsProtected } from "@/lib/feed/members";
import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * POST /api/runtime/agents/set-visibility
 *
 * Runtime-only callback: `agent_update`'s `run_visibility` parameter — the
 * chat-tool twin of the human Access tab (`PATCH /api/agents/[agentId]/access`)
 * — shares an agent with the workspace (`public`) or makes it owner-only
 * (`private`) again. Same rules as the human route:
 *
 *   - Only the agent's owner may change visibility, or a workspace
 *     owner/admin while the agent is workspace-shared; another member's
 *     private agent is refused (`canManageAgentAccessSync`, checked HERE
 *     against the acting user — the runtime's tool-side gate is not trusted).
 *   - Only 'public' | 'private' may be set; the 'admins' tier is seeded, never
 *     assigned through an API.
 *   - Making an ownerless agent private stamps the acting user as owner so the
 *     agent doesn't lock everyone out.
 *   - A private → public transition notifies the workspace (best-effort), same
 *     as sharing from the UI.
 *
 * Auth: per-tenant gateway secret. Body: { tenantId, actingUserId, slug, runVisibility }
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    tenantId?: unknown;
    actingUserId?: unknown;
    slug?: unknown;
    runVisibility?: unknown;
  } | null;
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "invalid body" }, { status: 400, headers: NO_STORE });
  }

  const tenantId = stringValue(body.tenantId);
  const actingUserId = stringValue(body.actingUserId);
  const slug = stringValue(body.slug);
  const runVisibility = body.runVisibility;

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
  if (runVisibility !== "public" && runVisibility !== "private") {
    return NextResponse.json(
      { error: "runVisibility must be 'public' or 'private'" },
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
    // An agent created without an acting user has no control-plane row until
    // the next agents read mirrors it; there is no visibility to change yet.
    return NextResponse.json(
      { error: `no control-plane record for agent '${slug}' yet — it is mirrored on the next agents refresh; retry after that` },
      { status: 404, headers: NO_STORE },
    );
  }

  if (!canManageAgentAccessSync(agent, actingUserId, role as "owner" | "admin" | "member")) {
    return NextResponse.json(
      {
        error:
          (agent.run_visibility ?? "public") === "private"
            ? `only the owner of agent '${slug}' may change its visibility — ask its current owner to change access`
            : `only the owner of agent '${slug}' or an agent computer owner/admin may change its visibility`,
      },
      { status: 403, headers: NO_STORE },
    );
  }

  const wasPublic = (agent.run_visibility ?? "public") === "public";
  if (runVisibility !== "private" && await onboardingAgentIsProtected(admin, tenantId, agent.slug)) {
    return NextResponse.json({ error: "This agent keeps personal onboarding history private and cannot be shared." }, { status: 409, headers: NO_STORE });
  }
  const patch: { run_visibility: string; owner_user_id?: string } = {
    run_visibility: runVisibility,
  };
  // Making an ownerless agent private would lock everyone out; stamp the
  // caller as owner so they retain access and can manage it (same guard as
  // the Access-tab PATCH).
  if (runVisibility === "private" && !agent.owner_user_id) {
    patch.owner_user_id = actingUserId;
  }

  const { error: updateError } = await admin
    .from("agents")
    .update(patch)
    .eq("tenant_id", tenantId)
    .eq("id", agent.id);
  if (updateError) {
    return NextResponse.json({ error: updateError.message }, { status: 500, headers: NO_STORE });
  }

  if (runVisibility === "public" && !wasPublic) {
    await notifyAgentSharedWithWorkspace({
      admin,
      tenantId,
      agent: { id: agent.id, slug: agent.slug, name: agent.name },
      actorUserId: actingUserId,
    });
  }
  scheduleAgentGroupSync(tenantId, [agent.slug]);

  return NextResponse.json(
    { ok: true, run_visibility: runVisibility, owner_user_id: patch.owner_user_id ?? agent.owner_user_id ?? null },
    { headers: NO_STORE },
  );
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}
