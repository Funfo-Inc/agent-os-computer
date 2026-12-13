import "server-only";

import { supabaseAdmin } from "@/lib/supabase/server";

import { embedVisitorVerdict } from "./visitor";

/**
 * Whether `userId` has an embed mapping in the agent computer `tenantId`: the
 * `embed_chain_members` row `ensureChainMember` (./session.ts) writes when the
 * embed provisions a visitor. Service-role only, so the account can neither
 * create nor remove it.
 *
 * Throws when the lookup fails. A caller must not guess: answering "not a
 * visitor" on an error would open what this check exists to close.
 */
export async function hasEmbedMapping(tenantId: string, userId: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin()
    .from("embed_chain_members")
    .select("user_id")
    .eq("tenant_id", tenantId)
    .eq("user_id", userId)
    .limit(1);
  if (error) throw new Error(`embed: visitor lookup failed: ${error.message}`);
  return (data?.length ?? 0) > 0;
}

/**
 * Whether the account is an embed visitor of this agent computer — an external
 * person the embed provisioned, who holds a real `role='member'` row but must
 * not see other members' identities, the Keychain or the member-only settings.
 *
 * Decided by the mapping row first and the `user_metadata.embed` stamp second
 * (see `embedVisitorVerdict`), so a visitor who clears their own stamp is
 * still a visitor. Throws when the lookup fails.
 */
export async function isEmbedVisitor(input: {
  tenantId: string;
  tenantSlug: string;
  userId: string;
  userMetadata: unknown;
}): Promise<boolean> {
  return embedVisitorVerdict({
    hasEmbedMapping: await hasEmbedMapping(input.tenantId, input.userId),
    userMetadata: input.userMetadata,
    tenantSlug: input.tenantSlug,
  });
}
