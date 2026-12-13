import "server-only";

import { stampAgentOwnership, workspaceOwnerUserId } from "@/lib/agents/ownership";
import { purgeAgentBrowserCredentials } from "@/lib/connections/browser-credentials";
import { forgetAgentSharedKeyAccess } from "@/lib/connections/shared-key-access";
import { deleteAgentWithCleanup } from "@/lib/data-deletion";
import { supabaseAdmin } from "@/lib/supabase/server";

export type MemberAgentOffboarding = {
  /** Slugs of private agents hard-deleted (runtime + transcripts + mirror row). */
  deletedPrivate: string[];
  /** Slugs of public agents re-owned by the workspace owner. */
  transferredPublic: string[];
  /** Agents left untouched because a step failed (agent still exists). */
  failed: { slug: string; error: string }[];
  /** Who received the public agents (null = memberless tenant, nothing moved). */
  newOwnerUserId: string | null;
};

/**
 * Off-board a removed member's agents. Call AFTER the `tenant_members` row is
 * gone so `workspaceOwnerUserId` can never resolve back to the removed user.
 *
 * - Private agents (their personal assistant, embed clones, anything built for
 *   themselves) are hard-deleted via the same path as DELETE /api/agents/[id]:
 *   runtime editor store first, then transcript purge, then the Supabase mirror
 *   row. If the runtime delete fails the Supabase row is kept too — dropping
 *   only the mirror would let the next mirror pass resurrect the agent as an
 *   unowned PUBLIC row (mirroring never writes ownership columns and the
 *   column default is 'public'). The delete takes the agent's saved website
 *   sign-ins with it (`deleteRuntimeAgent`).
 * - Public agents stay public but transfer to the workspace owner, so shared
 *   automations keep a live human owner — WITHOUT the removed member's saved
 *   website sign-ins, which are purged first: those passwords are theirs, not
 *   the agent computer owner's (`canAccessAgentSignIns`). A failed purge
 *   leaves the agent untransferred and reported in `failed`.
 * - Collaborator grants (`agent_members`) held by the removed user are revoked.
 *
 * Best-effort by design: membership is already deleted when this runs, so
 * per-agent failures are reported, never thrown.
 */
export async function offboardMemberAgents(
  tenantId: string,
  removedUserId: string,
): Promise<MemberAgentOffboarding> {
  const admin = supabaseAdmin();
  const result: MemberAgentOffboarding = {
    deletedPrivate: [],
    transferredPublic: [],
    failed: [],
    newOwnerUserId: null,
  };

  // Revoke collaborator grants first — independent of owned agents, and a
  // removed user must not keep run access to private agents they were invited
  // to.
  const { error: grantsError } = await admin
    .from("agent_members")
    .delete()
    .eq("tenant_id", tenantId)
    .eq("user_id", removedUserId);
  if (grantsError) {
    console.warn(
      `[member-offboarding] revoke agent_members grants for ${removedUserId}`,
      grantsError,
    );
  }

  const { data: owned, error: ownedError } = await admin
    .from("agents")
    .select("slug, run_visibility")
    .eq("tenant_id", tenantId)
    .eq("owner_user_id", removedUserId);
  if (ownedError) {
    result.failed.push({ slug: "*", error: ownedError.message });
    return result;
  }
  if (!owned || owned.length === 0) return result;

  const privateSlugs = owned
    .filter((row) => row.run_visibility === "private")
    .map((row) => row.slug as string);
  const publicSlugs = owned
    .filter((row) => row.run_visibility !== "private")
    .map((row) => row.slug as string);

  if (publicSlugs.length > 0) {
    result.newOwnerUserId = await workspaceOwnerUserId(tenantId);
    for (const slug of publicSlugs) {
      if (!result.newOwnerUserId || result.newOwnerUserId === removedUserId) {
        result.failed.push({ slug, error: "no agent computer owner to transfer to" });
        continue;
      }
      try {
        await purgeAgentBrowserCredentials({ tenantId, agentSlug: slug });
        await forgetAgentSharedKeyAccess({ tenantId, agentSlug: slug });
        await stampAgentOwnership(tenantId, slug, {
          ownerUserId: result.newOwnerUserId,
        });
        result.transferredPublic.push(slug);
      } catch (err) {
        result.failed.push({
          slug,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  for (const slug of privateSlugs) {
    // The same delete as the agent's own: its data is owed too
    // (docs/data-deletion.md). No cleanup inside this request: a member can
    // own many agents, and the cron finishes each one's job.
    const deleted = await deleteAgentWithCleanup({
      tenantId,
      agentSlug: slug,
      reason: "member_removed",
      budgetMs: 0,
      allowUnsupported: false,
    });
    if (!deleted.ok) {
      result.failed.push({ slug, error: deleted.error });
      continue;
    }
    result.deletedPrivate.push(slug);
  }

  return result;
}
