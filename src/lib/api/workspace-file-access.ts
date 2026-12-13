import "server-only";

import { canRunAgent, type TenantRole } from "@/lib/agents/run-access";
import { supabaseAdmin } from "@/lib/supabase/server";

import { ownerWorkspaceSegments } from "./workspace-file-paths";

/**
 * Authorization for the agent-level workspace file APIs (`/api/workspace` tree
 * + `/api/workspace/file` preview/delete).
 *
 * The workspace tree contains PER-MEMBER private files under
 * `users/<segment>/workspace/...` (uploaded docs, thread outputs) and, when
 * decorated, member emails. Workspace membership alone is NOT enough to read
 * it — otherwise any member (including an embed visitor, who is minted as a
 * real `role='member'`) could pass another agent's slug and read every other
 * member's files and harvest their emails.
 *
 * Access tiers:
 *   - Any member (including owners/admins) who may RUN the agent (owns it, has an `agent_members` grant, or
 *     it's public) → "own": the shared `skills`/`reference` trees plus only
 *     their own `users/<segment>/`.
 *   - anyone else           → 404 (also covers an unknown slug, so we never
 *     confirm whether a private agent with that slug exists).
 *
 * The pure path/scoping helpers used to enforce this live in
 * `./workspace-file-paths` (unit-tested) and are re-exported here so both
 * routes import from one place.
 */

export {
  canReadFilePath,
  classifyListPath,
  filterOwnListing,
  ownerWorkspaceSegments,
  pathWithinOwnWorkspace,
  sanitizeWorkspaceSegment,
} from "./workspace-file-paths";

export type WorkspaceAccess =
  | { ok: false; status: 404; error: string }
  | { ok: true; scope: "own"; segments: Set<string> };

/**
 * Resolve how much of an agent's workspace the caller may read. Replaces the
 * old existence-only `tenantAgentSlug` check in both routes.
 */
export async function resolveWorkspaceAccess(params: {
  tenantId: string;
  agentSlug: string;
  userId: string;
  userEmail: string | null;
  role: TenantRole;
}): Promise<WorkspaceAccess> {
  const { data: agent } = await supabaseAdmin()
    .from("agents")
    .select("id, run_visibility, owner_user_id")
    .eq("tenant_id", params.tenantId)
    .eq("slug", params.agentSlug)
    .maybeSingle();
  if (!agent) return { ok: false, status: 404, error: "agent not found" };

  const mayRun = await canRunAgent({
    agentId: agent.id,
    runVisibility: agent.run_visibility,
    ownerUserId: agent.owner_user_id,
    userId: params.userId,
    callerRole: params.role,
  });
  // Deny with the same 404 as an unknown slug so a member can't probe which
  // private agents exist.
  if (!mayRun) return { ok: false, status: 404, error: "agent not found" };

  return {
    ok: true,
    scope: "own",
    segments: ownerWorkspaceSegments(params.userId, params.userEmail),
  };
}
