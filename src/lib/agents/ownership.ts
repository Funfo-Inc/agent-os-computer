import "server-only";

import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * Shared "stamp control-plane ownership after the mirror row exists" write.
 *
 * `mirrorRuntimeAgents` upserts on `(tenant_id, slug)` and NEVER touches the
 * control-plane ownership columns (`owner_user_id`, `run_visibility`), so an
 * ownership write applied after a slug's mirror row exists survives every later
 * mirror pass — no blanking race. This centralizes the pattern that POST
 * `/api/agents` and `agent-clone.ts` already open-code.
 *
 * Pass only the fields you want to change:
 *   - `ownerUserId` present → set `owner_user_id` (use `null` to clear).
 *   - `runVisibility` present → set `run_visibility`.
 * Omitting a field leaves the existing value untouched.
 */
export async function stampAgentOwnership(
  tenantId: string,
  slug: string,
  opts: {
    ownerUserId?: string | null;
    runVisibility?: "public" | "private";
    /**
     * Write only while the agent has no owner or already belongs to
     * `ownerUserId`. For a stamp that follows an earlier "is this the caller's
     * agent?" check: the agent may have been handed to someone else since.
     */
    unlessOwnedByAnother?: boolean;
  },
): Promise<void> {
  const patch: { owner_user_id?: string | null; run_visibility?: string } = {};
  if ("ownerUserId" in opts) patch.owner_user_id = opts.ownerUserId ?? null;
  if (opts.runVisibility) patch.run_visibility = opts.runVisibility;
  if (Object.keys(patch).length === 0) return;

  let update = supabaseAdmin()
    .from("agents")
    .update(patch)
    .eq("tenant_id", tenantId)
    .eq("slug", slug);
  if (opts.unlessOwnedByAnother && opts.ownerUserId) {
    update = update.or(`owner_user_id.is.null,owner_user_id.eq.${opts.ownerUserId}`);
  }
  const { error } = await update;
  if (error) {
    throw new Error(`could not stamp ownership for ${slug}: ${error.message}`);
  }
}

/**
 * The human who owns a workspace: the `tenant_members` row with `role='owner'`,
 * falling back to the earliest-joined member (the de-facto creator) if no row is
 * explicitly marked owner. Returns `null` only for a memberless tenant.
 *
 * Reused by ownership backfill and 管理者 / personal-assistant seeding so a
 * workspace-shared agent always belongs to a real human.
 */
export async function workspaceOwnerUserId(tenantId: string): Promise<string | null> {
  const admin = supabaseAdmin();

  const { data: owner } = await admin
    .from("tenant_members")
    .select("user_id")
    .eq("tenant_id", tenantId)
    .eq("role", "owner")
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle<{ user_id: string }>();
  if (owner?.user_id) return owner.user_id;

  // No explicit owner row — fall back to the first human who joined.
  const { data: earliest } = await admin
    .from("tenant_members")
    .select("user_id")
    .eq("tenant_id", tenantId)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle<{ user_id: string }>();
  return earliest?.user_id ?? null;
}

/**
 * True when `userId` is a member of the agent computer now.
 *
 * A saved connection (Google, GitHub, freee, …) can be keyed by the person who
 * made it, and the agent computer names that person when it asks for the
 * token. The lookup was by id alone, so the token of someone who had since
 * left kept being handed out. Callers treat "not a member" as "not connected".
 */
export async function isCurrentMember(tenantId: string, userId: string): Promise<boolean> {
  const { data } = await supabaseAdmin()
    .from("tenant_members")
    .select("user_id")
    .eq("tenant_id", tenantId)
    .eq("user_id", userId)
    .maybeSingle<{ user_id: string }>();
  return Boolean(data?.user_id);
}
