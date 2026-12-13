import { createHash, randomInt } from "node:crypto";

export const GLOBAL_AGENT_NAMES = [
  "amina",
  "arjun",
  "aya",
  "diego",
  "fatima",
  "hana",
  "hiro",
  "ines",
  "kenji",
  "laila",
  "luca",
  "mei",
  "mina",
  "noura",
  "rafa",
  "sana",
  "sofia",
  "tao",
  "yara",
  "zara",
] as const;

export function randomAgentSlug(excluded: Iterable<string> = []): string {
  const excludedSet = new Set(excluded);
  const available = GLOBAL_AGENT_NAMES.filter((name) => !excludedSet.has(name));
  const candidates = available.length > 0 ? available : GLOBAL_AGENT_NAMES;
  return candidates[randomInt(candidates.length)]!;
}

export function randomAgentSlugs(count: number): string[] {
  const slugs = new Set<string>();
  while (slugs.size < count) {
    slugs.add(randomAgentSlug(slugs));
  }
  return [...slugs];
}

/**
 * Stable short hash of a user id (first 8 hex of sha256). Deterministic so that
 * per-user agent slugs (personal assistants, per-user specialists) are
 * idempotent: the same user always resolves to the same slug, letting seeding
 * and backfill safely re-run without creating duplicates.
 */
export function shortUserHash(userId: string): string {
  return createHash("sha256").update(userId).digest("hex").slice(0, 8);
}

/**
 * Deterministic per-user slug for a member's Agent Manager.
 *
 * New seeds use the `agent-manager-` prefix so the slug matches the display
 * name. Members seeded before the rename keep their `assistant-<hash>` row
 * (see `legacyAgentManagerSlug`): live chat threads are bound to
 * `agent=assistant-<hash>`, so renaming an existing agent's slug would orphan
 * every conversation — `ensureMemberAgents` patches a legacy row in place and
 * only a member with neither slug gets this one.
 */
export function agentManagerSlug(userId: string): string {
  return `agent-manager-${shortUserHash(userId)}`;
}

/**
 * The pre-rename Agent Manager slug. Never used for new seeds — it exists so
 * seeding paths can recognize (and keep updating, under its original slug) an
 * Agent Manager created back when the agent was called "Assistant".
 */
export function legacyAgentManagerSlug(userId: string): string {
  return `assistant-${shortUserHash(userId)}`;
}

/**
 * Deterministic per-user slug for a member's Project Manager.
 *
 * Every member gets their own: `project_manage` adds the calling agent to the
 * new Project as an *owner*, so a single workspace-wide Project Manager would
 * accumulate ownership of (and auto-attach the Pages/Tables of) every Project
 * anyone ever started. Scoping it per member keeps each one owning only the
 * Projects its own member began.
 */
export function projectManagerSlug(userId: string): string {
  return `project-manager-${shortUserHash(userId)}`;
}

/** Slug shape of a member manager, for rows whose owner (and so hash) is unknown. */
const MEMBER_MANAGER_SLUG_PATTERN =
  /^(?:agent-manager|assistant|project-manager)-[0-9a-f]{8}$/i;

/**
 * Is this slug a member's seeded Agent Manager or Project Manager?
 *
 * The pair is workspace furniture rather than a user-made agent: every member
 * gets one of each at invite-accept, the Agent Manager is where that member
 * builds agents at all, and the Project Manager owns their Projects — so
 * neither may be deleted, by their owner or by a workspace admin. Nothing
 * re-seeds them on demand once removed. The delete exemption itself is
 * `isUndeletableAgentSlug` (src/lib/agents/edit-access.ts), which folds these
 * in with the 管理者; this module only answers the slug question, since
 * `default-agents.ts` imports it and can't be imported back.
 *
 * No schema column marks them; their slugs are the marker. Pass the row's
 * `owner_user_id` when it's known for an exact match against that member's
 * three possible slugs — that rules out a coincidental clone, since
 * `cloneSlugHint` of an agent named e.g. `assistant` produces the same shape.
 * Without an owner we fall back to the shape, which is safe in practice: clones
 * always stamp their cloner as owner, so an ownerless row is a legacy seed.
 */
export function isMemberManagerSlug(
  slug: string,
  ownerUserId?: string | null,
): boolean {
  if (!ownerUserId) return MEMBER_MANAGER_SLUG_PATTERN.test(slug);
  return (
    slug === agentManagerSlug(ownerUserId) ||
    slug === legacyAgentManagerSlug(ownerUserId) ||
    slug === projectManagerSlug(ownerUserId)
  );
}

/**
 * Strip clone-slug suffixes — `-<8 hex>` user-hash segments, each optionally
 * followed by a `-<n>` collision counter — from the end of a slug, recovering
 * the family base the original agent was named with: `zengin-c639fcc9-0f11a15c`
 * → `zengin`, `zengin-0f11a15c-2` → `zengin`. A chosen name like `gpt-5` is
 * untouched: a bare numeric segment only counts as a counter when it follows a
 * hash segment.
 */
export function agentSlugFamilyBase(slug: string): string {
  const base = slug.replace(/(?:-[0-9a-f]{8}(?:-\d+)?)+$/i, "");
  return base || slug;
}

/**
 * Default slug hint for a clone of `sourceSlug` by `userId`: the family base
 * plus the cloner's short hash. Flattening to the family base keeps slugs one
 * segment deep across fork generations — forking a fork hints `<base>-<hash>`,
 * never `<base>-<hash>-<hash>-…`. Lineage itself is tracked by
 * `cloned_from_agent_id`, not the slug.
 */
export function cloneSlugHint(sourceSlug: string, userId: string): string {
  return `${agentSlugFamilyBase(sourceSlug)}-${shortUserHash(userId)}`;
}
