/**
 * Runtime copy of which HQ groups each agent was added to.
 *
 * Groups are human-only until someone adds an agent by hand, and being added
 * is the grant: an agent in at least one group gets `group_read` and
 * `group_post` attached at build (agents.ts), with no `tool_names` entry — the
 * same auto-attach as Project membership. The control plane pushes each
 * affected agent's full list on every change (`/v1/group-membership/sync`,
 * src/lib/api/group-membership.ts) and the runtime rebuilds its agents; on
 * every boot the runtime also pulls the whole list, which repairs any push
 * that never landed.
 *
 * This copy only decides whether the tools are ATTACHED. Which groups a call
 * may reach is re-decided by the control plane on every call, so a stale or
 * missing copy can at worst leave an agent without the tools (fail closed) —
 * never reaching a group it has left.
 *
 * A small JSON file under `.funfo/` (root-owned, 0600, write-and-rename like
 * the uid map) rather than a table: it is read once per agent build and
 * written only on a push.
 */

import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { callAgentOsApi } from "./tool-http.js";

type GroupMembershipFile = Record<string, string[]>;

function membershipPath(root: string): string {
  return join(root, ".funfo", "group-membership.json");
}

function readAll(root: string): GroupMembershipFile {
  try {
    const parsed = JSON.parse(readFileSync(membershipPath(root), "utf8")) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as GroupMembershipFile;
  } catch {
    // Missing (never synced) or unreadable → no groups, no tools.
    return {};
  }
}

/** The groups this agent was added to, or `[]` on any error (fail closed). */
export function agentGroupIds(root: string, agentSlug: string): string[] {
  const ids = readAll(root)[agentSlug];
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
}

type GroupMembershipEntry = { agentSlug: string; groupIds: readonly string[] };

/**
 * Replace the listed agents' group lists — each entry is that agent's FULL
 * set, so a removal actually disappears. An empty list drops the agent.
 */
export function setAgentGroupIds(root: string, entries: readonly GroupMembershipEntry[]): void {
  const all = readAll(root);
  for (const entry of entries) {
    if (entry.groupIds.length === 0) delete all[entry.agentSlug];
    else all[entry.agentSlug] = [...new Set(entry.groupIds)];
  }
  writeAll(root, all);
}

/**
 * Replace the WHOLE copy with the control plane's full snapshot — the boot
 * pull. Returns whether anything changed, so the caller rebuilds agents only
 * when an agent actually gained or lost the group tools.
 */
export function replaceAllAgentGroupIds(
  root: string,
  entries: readonly GroupMembershipEntry[],
): boolean {
  const next: GroupMembershipFile = {};
  for (const entry of entries) {
    if (entry.groupIds.length > 0) next[entry.agentSlug] = [...new Set(entry.groupIds)].sort();
  }
  const current = readAll(root);
  const normalize = (file: GroupMembershipFile) =>
    JSON.stringify(
      Object.keys(file)
        .sort()
        .map((slug) => [slug, [...(file[slug] ?? [])].sort()]),
    );
  if (normalize(current) === normalize(next)) return false;
  writeAll(root, next);
  return true;
}

/**
 * Pull the tenant's full group membership from the control plane and replace
 * the copy — once per boot, so a push that never landed (a failed wake, or
 * one sent while this tenant ran an image without the sync endpoint) is
 * repaired on the next start. Returns whether the copy changed. Leaves the
 * copy untouched on any failure: a stale list beats an emptied one.
 */
export async function pullGroupMembership(input: {
  root: string;
  apiUrl: string | null | undefined;
  gatewaySecret: string;
  tenantId: string;
}): Promise<boolean> {
  if (!input.apiUrl) return false;
  const res = await callAgentOsApi(`${input.apiUrl}/api/runtime/feed/memberships`, input.gatewaySecret, {
    tenantId: input.tenantId,
  });
  if (!res.ok) return false;
  const entries = parseGroupMembershipSync(await res.json().catch(() => null));
  return entries ? replaceAllAgentGroupIds(input.root, entries) : false;
}

function writeAll(root: string, all: GroupMembershipFile): void {
  const path = membershipPath(root);
  mkdirSync(join(root, ".funfo"), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(all)}\n`, "utf8");
  renameSync(tmp, path);
  try {
    chmodSync(path, 0o600);
  } catch {
    // Best-effort, as for the uid map.
  }
}

/** The sync payload, validated: `{ agents: [{ agent_slug, group_ids }] }`. */
export function parseGroupMembershipSync(
  body: unknown,
): { agentSlug: string; groupIds: string[] }[] | null {
  const agents = (body as { agents?: unknown } | null)?.agents;
  if (!Array.isArray(agents)) return null;
  const entries: { agentSlug: string; groupIds: string[] }[] = [];
  for (const raw of agents) {
    const entry = (raw ?? {}) as { agent_slug?: unknown; group_ids?: unknown };
    if (typeof entry.agent_slug !== "string" || !Array.isArray(entry.group_ids)) continue;
    entries.push({
      agentSlug: entry.agent_slug,
      groupIds: entry.group_ids.filter((id): id is string => typeof id === "string" && id.length > 0),
    });
  }
  return entries;
}
