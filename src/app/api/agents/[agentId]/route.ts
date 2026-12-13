import { userVersionEditor } from "@/lib/api/version-editor";
import { NextResponse, type NextRequest } from "next/server";

import { decorateForCaller, loadCallerGrants } from "@/lib/api/agent-caller-access";
import { canEditAgentBySlug, notifyAgentEditedBySlug } from "@/lib/api/agent-edit-guard";
import { staleMirrorAgents } from "@/lib/api/agent-mirror";
import { currentTenant } from "@/lib/api/current-tenant";
import {
  loadRuntimeAgent,
  loadSupabaseAgent,
  mirrorRuntimeAgents,
  saveRuntimeAgent,
  toApiAgent,
} from "@/lib/api/runtime-agents";
import { deleteAgentWithCleanup } from "@/lib/data-deletion";
import { isModelOnlyAgentPatch, isUndeletableAgentSlug } from "@/lib/agents/edit-access";
import { notifyAgentDeleted } from "@/lib/agents/share-notifications";
import { forbiddenSubagentSlugsForCaller } from "@/lib/api/subagent-guard";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
// Deleting wakes a sleeping agent computer (minutes) and then clears what the
// agent left; the request must not be cut off in between.
export const maxDuration = 300;

const NO_STORE = { "Cache-Control": "no-store" } as const;

type Params = { params: Promise<{ agentId: string }> };

/** A list field as sent by the editor: absent (no change) vs an array to save. */
function stringArray(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  return value.filter((entry): entry is string => typeof entry === "string" && entry.length > 0);
}

/**
 * GET /api/agents/[agentId]
 *
 * One agent's full row: the prompt text (`instructions`, `systemPrompt`,
 * `communicationRules`) and profile card the default list leaves out. Read
 * from the runtime editor and laid over the Supabase index row, mirroring the
 * index when it drifted — the single-agent twin of the list's full view. If
 * the agent computer cannot be asked (asleep, unreachable) the index row is
 * served alone and `runtime.ok` says so.
 *
 * Private configuration is redacted unless the caller has access, as on the
 * list. Management metadata and capability flags remain available.
 *
 * `agentId` is the agent slug, as for PATCH and DELETE.
 */
export async function GET(_request: NextRequest, { params }: Params) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }
  // The agent computer lower-cases a slug; the index matches it exactly. Use
  // one spelling for both, or `SANA` would name the agent to one and nothing
  // to the other, and the access rules read from the index would not apply.
  const agentId = (await params).agentId.trim().toLowerCase();
  const [runtime, indexedBefore, grants] = await Promise.all([
    loadRuntimeAgent(tenant.tenantId, agentId, { timeoutMs: 10_000 }),
    loadSupabaseAgent(tenant.tenantId, agentId),
    loadCallerGrants(tenant.tenantId, tenant.userId),
  ]);
  if (!indexedBefore.ok) {
    return NextResponse.json({ error: indexedBefore.error }, { status: 500, headers: NO_STORE });
  }
  let indexed = indexedBefore.agent;
  const live = runtime.ok && runtime.agent && runtime.agent.status !== "archived" ? runtime.agent : null;
  if (live && staleMirrorAgents([live], indexed ? [indexed] : []).length > 0) {
    const mirror = await mirrorRuntimeAgents(tenant.tenantId, [live]);
    if (!mirror.ok) {
      return NextResponse.json({ error: mirror.error }, { status: 500, headers: NO_STORE });
    }
    const reloaded = await loadSupabaseAgent(tenant.tenantId, agentId);
    if (!reloaded.ok) {
      return NextResponse.json({ error: reloaded.error }, { status: 500, headers: NO_STORE });
    }
    indexed = reloaded.agent;
  }
  // Who owns an agent and who may see it is in the index row. With no row
  // there is nothing to hide its instructions by, so there is nothing to show:
  // building the answer from the agent computer alone treated the agent as
  // public and ownerless.
  const row = runtime.ok && runtime.agent && indexed ? toApiAgent(runtime.agent, indexed) : indexed;
  if (!row) {
    return NextResponse.json({ error: "agent not found" }, { status: 404, headers: NO_STORE });
  }
  const [agent] = decorateForCaller([row], tenant, grants);
  return NextResponse.json(
    { agent, runtime: { ok: runtime.ok, asleep: runtime.asleep, error: runtime.error } },
    { headers: NO_STORE },
  );
}

export async function PATCH(request: NextRequest, { params }: Params) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }
  // The agent computer lower-cases a slug; the index matches it exactly. Use
  // one spelling for both, or `SANA` would name the agent to one and nothing
  // to the other, and the access rules read from the index would not apply.
  const agentId = (await params).agentId.trim().toLowerCase();
  // Per-agent edit rule (owner/collaborators; workspace admins only for
  // workspace-shared agents) — a private agent owned by another member is
  // read-only here, admins included, except for its model (below).
  const canEdit = await canEditAgentBySlug({
    tenantId: tenant.tenantId,
    agentSlug: agentId,
    userId: tenant.userId,
    callerRole: tenant.role,
  });
  const body = await request.json().catch(() => null);
  // The edit rule's one carve-out (edit-access.ts `canChangeAgentModelSync`):
  // an agent computer owner/admin may change ANY agent's model, in a request
  // that carries nothing else. Every other field still needs edit access.
  const modelChangeByAdmin =
    !canEdit &&
    (tenant.role === "owner" || tenant.role === "admin") &&
    isModelOnlyAgentPatch(body, agentId);
  if (!canEdit && !modelChangeByAdmin) {
    return NextResponse.json({ error: "forbidden" }, { status: 403, headers: NO_STORE });
  }

  // Delegation is a run: attaching an agent as a subagent hands it work through
  // an `agent-<slug>` tool. Agent config is workspace-readable, so without this
  // an editor could wire in a teammate's private agent and read through it.
  const requestedSubagents = stringArray(
    (body as Record<string, unknown> | null)?.subagent_slugs,
  );
  if (requestedSubagents) {
    const forbidden = await forbiddenSubagentSlugsForCaller({
      tenantId: tenant.tenantId,
      agentSlug: agentId,
      userId: tenant.userId,
      callerRole: tenant.role,
      requested: requestedSubagents,
    });
    if (forbidden.length > 0) {
      return NextResponse.json(
        {
          error: `You don't have access to run these agents, so they can't be added as subagents: ${forbidden.join(", ")}`,
          slugs: forbidden,
        },
        { status: 403, headers: NO_STORE },
      );
    }
  }

  const save = await saveRuntimeAgent(tenant.tenantId, body, "PATCH", agentId, await userVersionEditor(tenant.userId));
  if (!save.ok) {
    return NextResponse.json(
      { error: save.error },
      { status: save.status, headers: NO_STORE },
    );
  }

  if (save.agent.status !== "archived") {
    const mirror = await mirrorRuntimeAgents(tenant.tenantId, [save.agent]);
    if (!mirror.ok) {
      return NextResponse.json(
        { error: mirror.error },
        { status: 500, headers: NO_STORE },
      );
    }
  }

  // The owner hears about changes they didn't make (no-op for self-edits).
  await notifyAgentEditedBySlug({
    tenantId: tenant.tenantId,
    agentSlug: agentId,
    actorUserId: tenant.userId,
  });

  return NextResponse.json({ agent: modelChangeByAdmin ? { slug: save.agent.slug, model: save.agent.model } : save.agent }, { headers: NO_STORE });
}

/**
 * DELETE /api/agents/[agentId]
 *
 * Remove a workspace agent: drop it from the runtime, purge its chat
 * transcripts, and delete the Supabase mirror row. General-purpose (any agent),
 * unlike the template-gated specialist "Remove from team" route — so an agent
 * whose specialist template no longer exists (e.g. a renamed specialist) can
 * still be removed from the agent page.
 *
 * `agentId` is the agent slug (the agent-detail UI passes `agent.id`, which holds
 * the slug), the same value the PATCH handler above forwards.
 *
 * Owner-or-admin, except that the seeded 管理者 and a member's Agent Manager /
 * Project Manager can't be deleted at all (`isUndeletableAgentSlug`).
 *
 * Note: a CLI-provisioned specialist (Lark/Browser/Reviews) also installed a
 * runtime tool + catalog entry; deleting the agent here leaves those in place —
 * use the runtime-tool uninstall flow to remove those too.
 */
export async function DELETE(_request: NextRequest, { params }: Params) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }

  // The agent computer lower-cases a slug; the index matches it exactly. Use
  // one spelling for both, or `SANA` would name the agent to one and nothing
  // to the other, and the access rules read from the index would not apply.
  const agentId = (await params).agentId.trim().toLowerCase();
  const { data: row } = await supabaseAdmin()
    .from("agents")
    .select("id, name, owner_user_id")
    .eq("tenant_id", tenant.tenantId)
    .eq("slug", agentId)
    .maybeSingle<{ id: string; name: string | null; owner_user_id: string | null }>();

  if (!["owner", "admin"].includes(tenant.role)) {
    // Plain members may still delete agents they own (clones stamp the caller
    // as owner) — same owner-or-admin rule as the access route's canManageAccess.
    if (!row?.owner_user_id || row.owner_user_id !== tenant.userId) {
      return NextResponse.json({ error: "forbidden" }, { status: 403, headers: NO_STORE });
    }
  }

  // The seeded 管理者 and a member's Agent Manager / Project Manager are exempt
  // for everyone, their owner and workspace admins included: they're seeded
  // once and nothing re-seeds them on demand. Removing a member from the
  // workspace still takes their pair with them — offboarding deletes through
  // `offboardMemberAgents`, not through this route.
  if (isUndeletableAgentSlug(agentId, row?.owner_user_id)) {
    return NextResponse.json(
      {
        error: "This agent is part of the agent computer setup and can't be deleted.",
      },
      { status: 403, headers: NO_STORE },
    );
  }

  // Deletes the agent, then everything it left (memory, files, run logs,
  // activity records, leftover rows). What can't finish inside this request
  // is finished by the deletion job (docs/data-deletion.md).
  const deleted = await deleteAgentWithCleanup({
    tenantId: tenant.tenantId,
    agentSlug: agentId,
    requestedBy: tenant.userId,
  });
  if (!deleted.ok) {
    return NextResponse.json({ error: deleted.error }, { status: 502, headers: NO_STORE });
  }

  // An admin may destroy someone else's agent, but never silently: its owner
  // hears about it (a no-op when the owner deleted it themselves).
  if (row) {
    await notifyAgentDeleted({
      admin: supabaseAdmin(),
      tenantId: tenant.tenantId,
      agent: { id: row.id, slug: agentId, name: row.name ?? agentId },
      ownerUserId: row.owner_user_id,
      actorUserId: tenant.userId,
    });
  }

  return NextResponse.json(
    { ok: true, deleted: deleted.deleted, cleanup: deleted.cleanup },
    { headers: NO_STORE },
  );
}
