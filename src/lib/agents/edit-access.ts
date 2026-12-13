import type { TenantRole } from "@/lib/agents/run-access";
import { isMemberManagerSlug } from "@/lib/mastra/agent-slugs";
import { isAdminAgentSlug } from "@/lib/mastra/default-agents";

/**
 * Per-user *edit* access control for agents — who may change an agent's
 * config (instructions, tools, LLM, skills, subagents, publish/restore).
 *
 * Config *visibility* stays workspace-wide (the clone gallery reads every
 * row) and *run* access is decided separately in run-access.ts. Editing is a
 * third axis, keyed off the same ownership columns:
 *
 *   - The agent's `owner_user_id`, and members holding an `agent_members`
 *     grant with role 'editor' (collaborators, e.g. a builder retained after
 *     an ownership hand-off), may always edit. A plain 'runner' grant — what
 *     "share this agent with Aki" hands out — confers run access only:
 *     letting someone chat with an agent must not let them rewrite it.
 *   - run_visibility = 'private' → NOBODY else may edit, workspace
 *     owners/admins included. A private agent can hold its owner's personal
 *     OAuth connections, so letting an admin rewrite its instructions would
 *     let them act through the owner's accounts. Admins keep the explicit
 *     delete path, but cannot transfer ownership or change private access.
 *     The one field they may still set is the model
 *     (`canChangeAgentModelSync`).
 *   - run_visibility = 'public' | 'admins' → the agent is workspace-shared
 *     infrastructure (seeded Leader/workers, specialists, or an agent its
 *     owner published to the team), so workspace owners/admins may edit it
 *     too — every seeded agent is stamped to a human (usually the workspace
 *     owner), so ownership alone can't distinguish personal from shared.
 *
 * Pure module (unit-tested); the DB-backed route guard lives in
 * `src/lib/api/agent-edit-guard.ts`.
 */

export type AgentEditAccessFields = {
  run_visibility?: string | null;
  owner_user_id?: string | null;
};

/**
 * What an `agent_members` row confers. 'runner' is the default and the only
 * thing the sharing paths hand out (Access tab "share with specific people",
 * the `agent_share` chat tool); 'editor' additionally clears the edit rule
 * here and is granted only by a deliberate human action — the Access tab's
 * per-member role control, or an ownership hand-off retaining the outgoing
 * owner.
 */
export type AgentGrantRole = "runner" | "editor";

export const AGENT_GRANT_ROLES = ["runner", "editor"] as const;

export const DEFAULT_AGENT_GRANT_ROLE: AgentGrantRole = "runner";

export function isAgentGrantRole(value: unknown): value is AgentGrantRole {
  return value === "runner" || value === "editor";
}

function isAdminRole(role: TenantRole | string | null | undefined): boolean {
  return role === "owner" || role === "admin";
}

/**
 * Synchronous check when the caller already knows the agent's ownership
 * fields and (optionally) the set of agent ids the user holds an 'editor'
 * grant on. Used by the agents listing to compute `can_edit` for every agent
 * in one pass.
 *
 * `editorAgentIds` must be the EDITOR grants only — pass the run-grant set
 * here and plain sharing silently becomes edit access again, which is the
 * conflation this split exists to undo. `loadCallerEditorGrants`
 * (src/lib/api/agent-edit-guard.ts) is the loader that filters correctly.
 */
export function canEditAgentSync(
  agent: AgentEditAccessFields & { id?: string },
  userId: string,
  editorAgentIds?: Set<string>,
  callerRole?: TenantRole | null,
): boolean {
  if (agent.owner_user_id && agent.owner_user_id === userId) return true;
  if (agent.id && editorAgentIds?.has(agent.id)) return true;
  const visibility = agent.run_visibility ?? "public";
  if (visibility !== "private") return isAdminRole(callerRole);
  return false;
}

/**
 * Who may change an agent's MODEL — the one config field an agent computer
 * owner/admin may set on any agent, another member's private agent included.
 *
 * Everyone who may edit the agent may change its model; on top of that an
 * owner/admin always may. The model decides which account pays for the
 * agent's turns (the agent computer's ChatGPT subscription or its API key) and
 * which model answers — running the agent computer, not authoring the agent.
 * It can't make the agent act differently on its owner's behalf the way
 * instructions, tools or skills can, which is what the edit rule above
 * protects. The owner is still notified, like any edit by someone else.
 *
 * Applies to requests that change nothing BUT the model — see
 * `isModelOnlyAgentPatch`. The chat twin is the runtime's "model" action in
 * `authorizeAgentAction` (apps/mastra-runtime/src/tools/agent-admin.ts).
 */
export function canChangeAgentModelSync(
  agent: AgentEditAccessFields & { id?: string },
  userId: string,
  editorAgentIds?: Set<string>,
  callerRole?: TenantRole | null,
): boolean {
  return isAdminRole(callerRole) || canEditAgentSync(agent, userId, editorAgentIds, callerRole);
}

/** Keys a model-only change may carry: the model, plus bookkeeping. */
const MODEL_ONLY_PATCH_KEYS: ReadonlySet<string> = new Set(["slug", "model", "changeMessage"]);

/**
 * True when a config PATCH body changes nothing but the model: `model` is a
 * non-empty string, a `slug` (if sent) names this same agent, and every other
 * key is `changeMessage`. Only this exact shape clears the admin model
 * carve-out (`canChangeAgentModelSync`); anything more needs edit access.
 */
export function isModelOnlyAgentPatch(body: unknown, agentSlug: string): boolean {
  if (!body || typeof body !== "object" || Array.isArray(body)) return false;
  const record = body as Record<string, unknown>;
  if (typeof record.model !== "string" || record.model.trim().length === 0) return false;
  if (record.slug !== undefined && record.slug !== agentSlug) return false;
  return Object.keys(record).every((key) => MODEL_ONLY_PATCH_KEYS.has(key));
}

/**
 * Who may delete an agent: its owner or a workspace owner/admin —
 * the rule the DELETE route enforces. Exposed so listings can
 * decorate `can_delete` without re-deriving it client-side.
 *
 * Ownership transfer is a separate, owner-only capability. Deletion does not
 * grant access to an agent's connected accounts. Changing who may run an
 * agent is also separate: see `canManageAgentAccessSync`.
 */
export function canManageAgentSync(
  agent: AgentEditAccessFields,
  userId: string,
  callerRole?: TenantRole | null,
): boolean {
  if (agent.owner_user_id && agent.owner_user_id === userId) return true;
  return isAdminRole(callerRole);
}

/** Only the current agent owner may transfer it, regardless of tenant role or grants. */
export function canTransferAgentOwnershipSync(
  agent: Pick<AgentEditAccessFields, "owner_user_id">,
  userId: string,
): boolean {
  return Boolean(userId && agent.owner_user_id === userId);
}

/**
 * Who may change an agent's run access — its visibility, its cloneable flag,
 * and the per-member grant list with each grant's role (the Access tab, and the
 * `agent_share` / `agent_update run_visibility` chat tools).
 *
 * Same shape as the edit rule, minus editor grants: the owner always; a
 * workspace owner/admin only while the agent is workspace-shared (public /
 * admins); NOBODY else on a private agent. Managing access used to be an
 * admin power on every agent, which quietly undid the edit split — an admin
 * holding a plain 'runner' grant on a member's private agent could promote
 * that grant to 'editor' on the Access tab, and nothing told the owner. The
 * admin cannot bypass this restriction by taking ownership: only the current
 * owner may transfer an agent (`canTransferAgentOwnershipSync`).
 *
 * An 'editor' collaborator is deliberately NOT cleared here. Editing the
 * agent's config and deciding who may run it are different rights, and an
 * editor who could hand out editor grants would be able to give away the
 * agent — that stays with its owner.
 *
 * An ownerless private agent admits nobody, as under the edit rule, and needs
 * operator repair before it can be managed.
 */
export function canManageAgentAccessSync(
  agent: AgentEditAccessFields,
  userId: string,
  callerRole?: TenantRole | null,
): boolean {
  if (agent.owner_user_id && agent.owner_user_id === userId) return true;
  const visibility = agent.run_visibility ?? "public";
  if (visibility === "private") return false;
  return isAdminRole(callerRole);
}

/**
 * Seeded agents nobody may delete — not their owner, not a workspace
 * owner/admin: the workspace 管理者 (`administrator`, or `leader` on older
 * workspaces) and every member's Agent Manager / Project Manager pair.
 *
 * These are workspace furniture rather than user-made agents. Each is seeded
 * exactly once — the 管理者 at provisioning, the pair at invite-accept — and
 * nothing re-seeds them on demand, so a delete is unrecoverable through the
 * product: it would strip a member of the agent they build agents with, or the
 * one that owns their Projects, or the workspace of its ops officer.
 *
 * Orthogonal to `canManageAgentSync`: access, config edits, and ownership
 * transfer follow their own rules on these rows — only delete is off.
 * Pass the row's `owner_user_id` when known; `isMemberManagerSlug` uses it to
 * tell a real seed from a clone that merely landed on the same slug shape.
 *
 * Removing a *member* still takes their pair with them — offboarding deletes
 * through `offboardMemberAgents`, which doesn't consult this.
 */
export function isUndeletableAgentSlug(
  slug: string,
  ownerUserId?: string | null,
): boolean {
  return isAdminAgentSlug(slug) || isMemberManagerSlug(slug, ownerUserId);
}
