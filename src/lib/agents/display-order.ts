/**
 * Display ordering for agent lists (chat sidebar "Agent Members", the fleet,
 * the command palette). Agents are stored/returned in creation order, which is
 * meaningless to a reader — this sorts them into a stable, legible order:
 *
 *   1. the workspace 管理者 (admin agent) first (it sits at the top), then
 *   2. everyone else by their slug.
 *
 * The slug is the tiebreak key (not the name) because names are mutable — a
 * rename shouldn't reshuffle the list. Slugs are stable per agent. The admin is
 * detected by its stable slug (`administrator` on new workspaces, `leader` on
 * existing ones) OR, as a fallback for legacy renamed leaders, by name.
 *
 * Pure + isomorphic (no server-only / client-only deps) so the same comparator
 * runs in the `/api/agents` route and in client components.
 */

import { ADMIN_AGENT_SLUGS } from "@/lib/mastra/default-agents";

/** A name denotes a team lead / admin — pinned to the top of the list. */
export function isLeaderName(name: string): boolean {
  const n = name.toLowerCase();
  return (
    n.includes("leader") ||
    name.includes("リーダー") ||
    name.includes("队长") ||
    name.includes("隊長") ||
    name.includes("管理者")
  );
}

/** The workspace 管理者 — by stable admin slug or (legacy) by name. */
export function isAdminAgent(agent: { name: string; slug: string }): boolean {
  return ADMIN_AGENT_SLUGS.has(agent.slug) || isLeaderName(agent.name);
}

/**
 * Whether an agent belongs in the current user's "Agent Members" list. The
 * chat sidebar is personal: it shows the agents you own, plus shared ones —
 * legacy/unowned agents (visible to everyone) and public or explicitly-granted
 * agents owned by other members. The `admins`-visibility tier is excluded
 * (unless owned/unowned) so the role broadening baked into `canRun` doesn't
 * leak the workspace admin agent into every member's list. Fields are optional
 * so partially-hydrated rows default to visible rather than flashing away.
 */
export function isVisibleTeamAgent(agent: {
  isOwner?: boolean;
  ownerUserId?: string | null;
  runVisibility?: string | null;
  canRun?: boolean;
}): boolean {
  if (agent.isOwner) return true;
  // `== null` catches both null and undefined: unowned/legacy agents (and
  // not-yet-hydrated rows) are shared with everyone.
  if (agent.ownerUserId == null) return true;
  if (agent.runVisibility === "admins") return false;
  return Boolean(agent.canRun);
}

/** Compare two agents for display: the 管理者 first, then by stable slug. */
export function compareAgentDisplay(
  a: { name: string; slug: string },
  b: { name: string; slug: string },
): number {
  const al = isAdminAgent(a);
  const bl = isAdminAgent(b);
  if (al !== bl) return al ? -1 : 1;
  return (a.slug || a.name).localeCompare(b.slug || b.name, undefined, {
    numeric: true,
    sensitivity: "base",
  });
}
