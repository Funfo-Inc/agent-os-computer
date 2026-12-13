import "server-only";

import { canEditAgentSync } from "@/lib/agents/edit-access";
import type { TenantRole } from "@/lib/agents/run-access";
import { notifyAgentConfigEdited } from "@/lib/agents/share-notifications";
import { loadRuntimeAgentVersions } from "@/lib/api/runtime-agents";
import { supabaseAdmin } from "@/lib/supabase/server";

/** How long a foreign-edit notification waits for the version history. */
const VERSION_HISTORY_TIMEOUT_MS = 5_000;

/**
 * DB-backed guards for "may this user edit this agent". Both load the agent's
 * ownership fields and apply the rule from `src/lib/agents/edit-access.ts`:
 * owner + 'editor' collaborators always; workspace owners/admins only when the
 * agent is workspace-shared (run_visibility public/admins) — a private agent
 * owned by another member is read-only for everyone else.
 *
 * Every `agent_members` lookup in this file filters `role = 'editor'` on
 * purpose. The table is primarily the RUN grant list, so an unfiltered read
 * would make "let Aki chat with this agent" mean "let Aki rewrite it".
 */

/**
 * The subset of `agentIds` the user may edit, resolved in two queries however
 * many agents are asked about. Same rule as `canEditAgentBySlug`; the bulk form
 * exists for listings that must decide per row — e.g. which agent-authored
 * discussion messages the caller may edit or remove.
 */
export async function editableAgentIds(params: {
  tenantId: string;
  agentIds: readonly (string | null)[];
  userId: string;
  callerRole: TenantRole;
}): Promise<Set<string>> {
  const ids = Array.from(new Set(params.agentIds.filter((id): id is string => Boolean(id))));
  const out = new Set<string>();
  if (ids.length === 0) return out;

  const admin = supabaseAdmin();
  const { data } = await admin
    .from("agents")
    .select("id, owner_user_id, run_visibility")
    .eq("tenant_id", params.tenantId)
    .in("id", ids);

  const undecided: string[] = [];
  for (const agent of (data ?? []) as {
    id: string;
    owner_user_id: string | null;
    run_visibility: string | null;
  }[]) {
    if (canEditAgentSync(agent, params.userId, undefined, params.callerRole)) out.add(agent.id);
    else undecided.push(agent.id);
  }

  // Same last-resort collaborator lookup as the by-slug guard, batched.
  if (undecided.length > 0) {
    const { data: grants } = await admin
      .from("agent_members")
      .select("agent_id")
      .eq("user_id", params.userId)
      .eq("role", "editor")
      .in("agent_id", undecided);
    for (const grant of (grants ?? []) as { agent_id: string }[]) out.add(grant.agent_id);
  }
  return out;
}

/**
 * Tell an agent's owner that somebody else just changed it. Call after a
 * SUCCESSFUL config mutation — never before one, and never from a read.
 *
 * Wired into the routes that change what an agent IS: PATCH config
 * (instructions/tools/model/subagents), publish, version restore, and skills.
 * The channel routes (`channels/`, `channels/slack-config/`) are guarded by the
 * same edit rule but don't notify yet — they change where an agent is
 * reachable, not what it does. Add the call there too if that gap starts to
 * matter; `teams/manifest` is a GET and must stay silent.
 *
 * Fire-and-forget by design: the notification is a courtesy, and a failure to
 * insert it must never fail the save that earned it. Self-edits, the common
 * case, cost one indexed lookup and stop there. A foreign edit also reads the
 * agent's version history from the agent computer (awake — it just saved) so
 * the owner is told what changed; that read is time-boxed, and when it fails
 * the notification goes out without the change list.
 */
export async function notifyAgentEditedBySlug(params: {
  tenantId: string;
  agentSlug: string;
  actorUserId: string;
}): Promise<void> {
  try {
    const admin = supabaseAdmin();
    const { data: agent } = await admin
      .from("agents")
      .select("id, slug, name, owner_user_id")
      .eq("tenant_id", params.tenantId)
      .eq("slug", params.agentSlug)
      .maybeSingle<{ id: string; slug: string; name: string | null; owner_user_id: string | null }>();
    if (!agent?.owner_user_id || agent.owner_user_id === params.actorUserId) return;
    const history = await loadRuntimeAgentVersions(params.tenantId, agent.slug, {
      timeoutMs: VERSION_HISTORY_TIMEOUT_MS,
    }).catch(() => null);
    await notifyAgentConfigEdited({
      admin,
      tenantId: params.tenantId,
      agent: { id: agent.id, slug: agent.slug, name: agent.name ?? agent.slug },
      ownerUserId: agent.owner_user_id,
      actorUserId: params.actorUserId,
      versions: history?.ok ? history.versions : null,
    });
  } catch (err) {
    console.error("[agent-edit-guard] edit notification failed", err);
  }
}

/**
 * The set of agent ids in a tenant that `userId` holds an 'editor' grant on,
 * in one query — the edit-side twin of `loadCallerAgentGrants`
 * (src/lib/agents/run-access.ts), which loads every grant regardless of role
 * because run access is what any grant confers.
 *
 * Listings need both sets: `can_run` is decided by the run grants, `can_edit`
 * by these.
 */
export async function loadCallerEditorGrants(
  tenantId: string,
  userId: string,
): Promise<Set<string>> {
  const { data } = await supabaseAdmin()
    .from("agent_members")
    .select("agent_id")
    .eq("tenant_id", tenantId)
    .eq("user_id", userId)
    .eq("role", "editor");
  return new Set((data ?? []).map((row) => row.agent_id));
}

/**
 * May the caller READ an agent's channel settings? They carry personal
 * contacts, connected account identities and live pairing links, so a private
 * agent's are its owner's and editors' only — a tenant role doesn't widen
 * that. A shared agent's stay readable by every member, as before: the chat
 * hub lists where it can be reached.
 */
export async function canReadAgentChannelsBySlug(params: {
  tenantId: string;
  agentSlug: string;
  userId: string;
  callerRole: TenantRole;
}): Promise<boolean> {
  const { data: agent } = await supabaseAdmin()
    .from("agents")
    .select("run_visibility")
    .eq("tenant_id", params.tenantId)
    .eq("slug", params.agentSlug)
    .maybeSingle<{ run_visibility: string | null }>();
  if (agent?.run_visibility !== "private") return true;
  return canEditAgentBySlug(params);
}

/**
 * Single-agent form used by the config-mutation endpoints (PATCH config,
 * publish, version restore, skills), which address an agent by slug.
 */
export async function canEditAgentBySlug(params: {
  tenantId: string;
  agentSlug: string;
  userId: string;
  callerRole: TenantRole;
}): Promise<boolean> {
  const admin = supabaseAdmin();
  const { data: agent } = await admin
    .from("agents")
    .select("id, owner_user_id, run_visibility")
    .eq("tenant_id", params.tenantId)
    // The spelling the agent computer will act on (it lower-cases a slug).
    // Matched as given, `SANA` found no row, fell to the admins-only rule
    // below, and the edit then landed on `sana`, whoever owns it.
    .eq("slug", params.agentSlug.trim().toLowerCase())
    .maybeSingle<{ id: string; owner_user_id: string | null; run_visibility: string | null }>();

  // No mirror row yet (an agent created since the last agents read): there is
  // no ownership to defer to, so keep the pre-ownership rule — admins only.
  if (!agent) {
    return params.callerRole === "owner" || params.callerRole === "admin";
  }

  if (canEditAgentSync(agent, params.userId, undefined, params.callerRole)) {
    return true;
  }

  // Last resort: an explicit collaborator grant (agent_members, role
  // 'editor'). Only worth the lookup once the cheap owner/visibility checks
  // have said no.
  const { data: grant } = await admin
    .from("agent_members")
    .select("user_id")
    .eq("agent_id", agent.id)
    .eq("user_id", params.userId)
    .eq("role", "editor")
    .maybeSingle();
  return Boolean(grant);
}
