// Whether an account is an external embed visitor in one particular agent
// computer.
//
// The embed stamps `user_metadata.embed` with the slug of the agent computer
// whose embed created the account (`ensureUser` in ./session.ts). The stamp is
// permanent, but the account is global: the same person can later accept an
// invitation to a different agent computer and join it as an ordinary member.
// Only the stamping agent computer treats them as a visitor; everywhere else
// they get what any other member gets (the member roster, the keychain,
// onboarding). Slugs are immutable, so the stamp keeps matching its agent
// computer.
//
// The stamp is a hint, never the proof. `user_metadata` belongs to the account:
// the person can change it with their own session, so a visitor could clear the
// stamp and stop being treated as one. The proof is the `embed_chain_members`
// row the control plane writes when it provisions a visitor, which only the
// service role can touch. Server code asks `isEmbedVisitor` in
// ./visitor-server.ts, which reads that row and falls back to the stamp; the
// two are combined by `embedVisitorVerdict` below.
//
// Pure + isomorphic so it can be unit-tested directly.

/**
 * True when `metadata` (an auth user's `user_metadata`) marks the account as an
 * embed visitor of the agent computer `tenantSlug`. A stamp that isn't a slug
 * can't be attributed to any agent computer, so it fails closed: a visitor
 * everywhere, as every embed account was before stamps were scoped.
 */
export function isEmbedVisitorIn(metadata: unknown, tenantSlug: string): boolean {
  if (!metadata || typeof metadata !== "object") return false;
  const stamp = (metadata as Record<string, unknown>).embed;
  if (stamp == null || stamp === "") return false;
  if (typeof stamp !== "string") return true;
  return stamp.trim().toLowerCase() === tenantSlug.trim().toLowerCase();
}

/**
 * Whether an account is an embed visitor of an agent computer, from both
 * sources: `hasEmbedMapping` (an `embed_chain_members` row for this account in
 * this agent computer — the record the account cannot change) and the
 * `user_metadata.embed` stamp (which it can).
 *
 * Either one is enough. The mapping row makes clearing the stamp useless; the
 * stamp still covers an account this agent computer stamped whose mapping row
 * is gone. Neither can turn a visitor into a member, which is the direction
 * that matters.
 */
export function embedVisitorVerdict(input: {
  hasEmbedMapping: boolean;
  userMetadata: unknown;
  tenantSlug: string;
}): boolean {
  return input.hasEmbedMapping || isEmbedVisitorIn(input.userMetadata, input.tenantSlug);
}
