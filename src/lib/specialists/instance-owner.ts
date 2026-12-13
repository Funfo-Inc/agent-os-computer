import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * True when the specialist instance named `agentSlug` is a live agent that now
 * belongs to someone other than `userId`.
 *
 * A specialist instance's slug is made from the id of the person who added it,
 * and the add and remove routes went by that slug alone. So after handing
 * their instance to someone else, the first person could still remove it, or
 * "add" it again and become its owner with the new owner's connections on it.
 */
export async function specialistInstanceBelongsToSomeoneElse(
  tenantId: string,
  agentSlug: string,
  userId: string,
): Promise<boolean> {
  const { data, error } = await supabaseAdmin()
    .from("agents")
    .select("owner_user_id, status")
    .eq("tenant_id", tenantId)
    .eq("slug", agentSlug)
    .maybeSingle<{ owner_user_id: string | null; status: string | null }>();
  // A lookup that failed is not "nobody else's": answering false here would
  // let the write this check guards go ahead on someone else's agent.
  if (error) throw new Error(`could not check who owns ${agentSlug}: ${error.message}`);
  if (!data || data.status === "deleted") return false;
  return Boolean(data.owner_user_id) && data.owner_user_id !== userId;
}

/**
 * Thrown when a re-sync would land on a specialist instance that now belongs to
 * someone else. A per-member instance keeps the slug made from its first
 * owner's id after a hand-over, so every path that re-syncs "the caller's"
 * instance by slug (Update, a tool's post-install) would otherwise rewrite the
 * new owner's agent and stamp the caller as its owner again.
 */
export class SpecialistOwnedElsewhereError extends Error {
  constructor() {
    super("This agent now belongs to someone else.");
    this.name = "SpecialistOwnedElsewhereError";
  }
}

/**
 * Stops a re-sync of "the caller's" instance when that instance now belongs to
 * someone else. Call it before the first write of every path that finds the
 * instance by its slug.
 */
export async function assertSpecialistInstanceIsCallers(
  tenantId: string,
  agentSlug: string,
  userId: string,
): Promise<void> {
  if (await specialistInstanceBelongsToSomeoneElse(tenantId, agentSlug, userId)) {
    throw new SpecialistOwnedElsewhereError();
  }
}
