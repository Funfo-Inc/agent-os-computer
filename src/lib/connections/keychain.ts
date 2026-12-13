import "server-only";

import { canAccessAgentSignIns } from "@/lib/agents/connection-scope";
import {
  normalizeCredentialSegment,
  parseBrowserSecretKey,
} from "@/lib/connections/browser-credential-key";
import { BROWSER_PASSWORD_HINT, parseBrowserCredentialMeta } from "@/lib/connections/browser-credentials";
import { allowedSignInSites } from "@/lib/connections/browser-signin-sites";
import { agentScopedRuntimeSecretKey } from "@/lib/api/runtime-secret-keys";
import { loadChatAudiences } from "@/lib/connections/shared-key-access";
import {
  OWN_KEY_PROVIDERS,
  type ChatAudience,
  type OwnKeyLane,
} from "@/lib/connections/shared-key-catalog";
import { RuntimeHttpError, tenantRuntimeApi } from "@/lib/runtime/client";
import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * The workspace Keychain (Settings → Keychain): the CALLER'S website
 * sign-ins in one list — the 1Password-style view over the same encrypted
 * runtime store the per-agent Connections card writes.
 *
 * One runtime per tenant holds every agent's `BROWSER_*` keys, so a single
 * `/admin/secrets/runtime?namespace=browser` listing feeds the keychain;
 * this module groups the rows by (agent, label), joins the normalized slug
 * segment back to the tenant's agent roster, and then FILTERS to what the
 * caller may see (`canAccessAgentSignIns`): sign-ins of agents they own,
 * and nothing else. A sign-in is personal even in metadata (username, site),
 * so agent computer owner/admin reveals nothing here — not unowned agents'
 * sign-ins, and not keys a deleted agent left behind (which deleting now
 * purges, see `purgeAgentBrowserCredentials`).
 *
 * Passwords stay write-only here exactly as in the per-agent view: rows carry
 * masked hints, never values. Only the `BROWSER_META__*` blob (username /
 * site URL) is readable — identifiers a password manager exists to display.
 */

export type KeychainItem = {
  /** The label the agent names in `browser_fill_secret`: normalized, uppercase, or a Japanese (any non-Latin) name as given. */
  label: string;
  /** The owning agent's real slug — always one of the caller's live agents. */
  agentSlug: string;
  agentName: string | null;
  /** The normalized slug segment from the key. */
  slugSegment: string;
  /** Dots (`BROWSER_PASSWORD_HINT`): never the value or any of its characters. */
  hint: string;
  username: string | null;
  site: string | null;
  /**
   * The sites the password may be typed on (browser-signin-sites.ts). Listed,
   * like the username, only to the agent's owner.
   */
  sites: string[];
  updatedAt: string | null;
  /**
   * May the CALLER update/remove this item? Always true today — items the
   * caller can't manage aren't listed at all (see canAccessAgentSignIns) —
   * kept so the payload shape survives a future visibility loosening.
   */
  canManage: boolean;
};

/** A key one of the caller's agents holds for itself. A masked hint, never the value. */
export type KeychainAgentKey = {
  lane: OwnKeyLane;
  provider: string;
  agentSlug: string;
  agentName: string | null;
  hint: string;
  updatedAt: string | null;
};

/** A channel one of the caller's agents is connected to. No credential, just what it is. */
export type KeychainChannel = {
  platform: string;
  label: string | null;
  status: string;
  agentSlug: string;
  agentName: string | null;
  updatedAt: string | null;
};

export type WorkspaceKeychain = {
  items: KeychainItem[];
  agentKeys: KeychainAgentKey[];
  channels: KeychainChannel[];
  /** Who can chat with each of the caller's agents, by slug. */
  audiences: Record<string, ChatAudience>;
  /** Agents whose credentials the caller may manage — the "Add sign-in" targets. */
  error: string | null;
};

type RuntimeSecretStatusRow = {
  namespace?: string;
  key?: string;
  masked?: string;
  updatedAt?: string;
  value?: string;
};

type AgentRow = {
  id: string;
  slug: string;
  name: string | null;
  owner_user_id: string | null;
  status: string;
  run_visibility: string;
};

export async function getWorkspaceKeychain(input: {
  tenantId: string;
  /** The signed-in caller — only sign-ins of agents they own are listed. */
  userId: string;
}): Promise<WorkspaceKeychain> {
  const admin = supabaseAdmin();
  const { data: agentRows, error: agentsError } = await admin
    .from("agents")
    .select("id, slug, name, owner_user_id, status, run_visibility")
    .eq("tenant_id", input.tenantId);
  if (agentsError) throw new Error(`agent lookup failed: ${agentsError.message}`);
  const liveAgents = ((agentRows ?? []) as AgentRow[]).filter((agent) => agent.status !== "deleted");
  const ownAgents = liveAgents.filter((agent) => agent.owner_user_id === input.userId);
  const ownBySlug = new Map(ownAgents.map((agent) => [agent.slug, agent]));

  const audienceById = await loadChatAudiences(input.tenantId, ownAgents);
  const audiences: Record<string, ChatAudience> = {};
  for (const agent of ownAgents) {
    audiences[agent.slug] = audienceById.get(agent.id) ?? { kind: "owner" };
  }

  // From the database, so they still list while the computer sleeps.
  const { data: channelRows, error: channelsError } = await admin
    .from("channel_connections")
    .select("agent_slug, platform, status, external_app_id, metadata, updated_at")
    .eq("tenant_id", input.tenantId);
  if (channelsError) throw new Error(`channel lookup failed: ${channelsError.message}`);
  const channels: KeychainChannel[] = (channelRows ?? [])
    .filter((row) => ownBySlug.has(row.agent_slug) && row.status !== "disconnected")
    .map((row) => {
      const displayName = (row.metadata as { displayName?: unknown } | null)?.displayName;
      return {
        platform: row.platform,
        label: typeof displayName === "string" && displayName ? displayName : row.external_app_id,
        status: row.status,
        agentSlug: row.agent_slug,
        agentName: ownBySlug.get(row.agent_slug)?.name ?? null,
        updatedAt: row.updated_at,
      };
    })
    .sort((a, b) => a.platform.localeCompare(b.platform) || a.agentSlug.localeCompare(b.agentSlug));

  let allRows: RuntimeSecretStatusRow[] = [];
  try {
    const body = await tenantRuntimeApi<{ secrets?: RuntimeSecretStatusRow[] }>(
      input.tenantId,
      "/admin/secrets/runtime",
    );
    allRows = Array.isArray(body?.secrets) ? body.secrets : [];
  } catch (err) {
    // A scaled-to-zero runtime is not an error state for a settings page —
    // degrade to an empty list with the marker the UI turns into a friendly
    // "runtime is asleep" note instead of a raw HTTP failure.
    if (err instanceof RuntimeHttpError && err.status === 503 && err.bodyText.includes('"asleep":true')) {
      return { items: [], agentKeys: [], channels, audiences, error: "runtime-asleep" };
    }
    throw err;
  }

  const rows = allRows.filter((row) => row.namespace === "browser");
  const agentsBySegment = new Map<string, AgentRow>();
  for (const agent of liveAgents) {
    agentsBySegment.set(normalizeCredentialSegment(agent.slug), agent);
  }

  const secretRows = new Map(allRows.map((row) => [row.key, row]));
  const agentKeys: KeychainAgentKey[] = ownAgents
    .flatMap((agent) =>
      OWN_KEY_PROVIDERS.flatMap((entry) => {
        const row = secretRows.get(agentScopedRuntimeSecretKey(entry.secretKey, agent.slug));
        if (!row) return [];
        return [
          {
            lane: entry.lane,
            provider: entry.provider,
            agentSlug: agent.slug,
            agentName: agent.name,
            hint: row.masked ?? "",
            updatedAt: row.updatedAt ?? null,
          },
        ];
      }),
    )
    .sort(
      (a, b) =>
        (a.agentName ?? a.agentSlug).localeCompare(b.agentName ?? b.agentSlug) ||
        a.provider.localeCompare(b.provider),
    );

  type Group = {
    slugSegment: string;
    label: string;
    hint: string;
    updatedAt: string | null;
    username: string | null;
    site: string | null;
    sites: string[];
    hasCredential: boolean;
  };
  const groups = new Map<string, Group>();
  for (const row of rows) {
    if (typeof row.key !== "string") continue;
    const parsed = parseBrowserSecretKey(row.key);
    if (!parsed) continue;
    const groupKey = `${parsed.slugSegment}\0${parsed.label}`;
    const group =
      groups.get(groupKey) ??
      ({
        slugSegment: parsed.slugSegment,
        label: parsed.label,
        hint: "",
        updatedAt: null,
        username: null,
        site: null,
        sites: [],
        hasCredential: false,
      } satisfies Group);
    if (parsed.kind === "credential") {
      group.hasCredential = true;
      group.hint = BROWSER_PASSWORD_HINT;
      group.updatedAt = row.updatedAt ?? null;
    } else {
      const meta = parseBrowserCredentialMeta(row.value);
      group.username = meta.username;
      group.site = meta.site;
      group.sites = allowedSignInSites(meta);
    }
    groups.set(groupKey, group);
  }

  const items = [...groups.values()]
    // A meta blob without its password is residue, not a sign-in — don't
    // render a keychain row that `browser_fill_secret` can't use.
    .filter((group) => group.hasCredential)
    .map((group) => ({ group, agent: agentsBySegment.get(group.slugSegment) ?? null }))
    // Sign-ins are personal: only the owning member sees theirs, whatever
    // their agent computer role. Filtered here, not flagged — an item the
    // caller may not manage is not theirs to list.
    .filter((entry): entry is { group: Group; agent: AgentRow } =>
      canAccessAgentSignIns(entry.agent, input.userId),
    )
    .map(({ group, agent }) => {
      return {
        label: group.label,
        agentSlug: agent.slug,
        agentName: agent.name,
        slugSegment: group.slugSegment,
        hint: group.hint,
        username: group.username,
        site: group.site,
        sites: group.sites,
        updatedAt: group.updatedAt,
        canManage: true,
      } satisfies KeychainItem;
    })
    .sort(
      (a, b) =>
        (a.agentName ?? a.agentSlug).localeCompare(b.agentName ?? b.agentSlug) ||
        a.label.localeCompare(b.label),
    );

  return { items, agentKeys, channels, audiences, error: null };
}
