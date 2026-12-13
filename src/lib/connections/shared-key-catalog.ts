/**
 * The agent computer's shared keys, and how each one's "who can use it" list is
 * built. Pure, so the Keychain page and the route share it. The rule itself is
 * enforced on the agent computer: apps/mastra-runtime/src/shared-key-policy.ts,
 * whose catalog this mirrors. docs/security/shared-key-approval.md is the overview.
 */

import { agentScopedRuntimeSecretKey } from "@/lib/api/runtime-secret-keys";

export const SHARED_KEY_IDS = [
  "openai",
  "anthropic",
  "gemini",
  "brave",
  "exa",
  "openrouter",
  "byteplus",
  "elevenlabs",
  "salesforce",
  "aws",
  "supabase",
  "vercel",
  "cloudflare",
] as const;

export type SharedKeyId = (typeof SHARED_KEY_IDS)[number];
export type SharedKeyWho = "all" | "approval";
export type SharedKeyStoredState = "approved" | "asked";

/** Which connection lane stores an agent's own key. */
export type OwnKeyLane = "exa" | "salesforce" | "aws" | "supabase" | "vercel" | "cloudflare";

type CatalogEntry = {
  /** Must equal `RuntimeKeyUsage.provider` (src/lib/models/provider-keys.ts). */
  provider: string;
  /** Written into the agent's folder, so its commands can read it. */
  staged: boolean;
  /** The tool that hands a staged key over. Only agents holding it can use the key. */
  toolId?: string;
  /** The secret that marks an agent's own key, and the lane that writes it. */
  ownKey?: { secretKey: string; lane: OwnKeyLane };
};

export const SHARED_KEY_CATALOG: Record<SharedKeyId, CatalogEntry> = {
  openai: { provider: "OpenAI", staged: false },
  anthropic: { provider: "Anthropic", staged: false },
  gemini: { provider: "Google Gemini", staged: false },
  brave: { provider: "Brave Search", staged: false },
  exa: { provider: "Exa", staged: false, ownKey: { secretKey: "EXA_API_KEY", lane: "exa" } },
  openrouter: { provider: "OpenRouter", staged: false },
  byteplus: { provider: "BytePlus", staged: false },
  elevenlabs: { provider: "ElevenLabs", staged: false },
  salesforce: {
    provider: "Salesforce",
    staged: true,
    toolId: "sf_pull_auth",
    ownKey: { secretKey: "SFDX_AUTH_URL", lane: "salesforce" },
  },
  aws: {
    provider: "AWS",
    staged: true,
    toolId: "aws_pull_auth",
    ownKey: { secretKey: "AWS_ACCESS_KEY_ID", lane: "aws" },
  },
  supabase: {
    provider: "Supabase",
    staged: true,
    toolId: "supabase_pull_auth",
    ownKey: { secretKey: "SUPABASE_ACCESS_TOKEN", lane: "supabase" },
  },
  vercel: {
    provider: "Vercel",
    staged: true,
    toolId: "vercel_pull_auth",
    ownKey: { secretKey: "VERCEL_TOKEN", lane: "vercel" },
  },
  cloudflare: {
    provider: "Cloudflare",
    staged: true,
    toolId: "cloudflare_pull_auth",
    ownKey: { secretKey: "CLOUDFLARE_API_TOKEN", lane: "cloudflare" },
  },
};

export function isSharedKeyId(value: unknown): value is SharedKeyId {
  return typeof value === "string" && (SHARED_KEY_IDS as readonly string[]).includes(value);
}

export function sharedKeyIdForProvider(provider: string): SharedKeyId | null {
  return SHARED_KEY_IDS.find((id) => SHARED_KEY_CATALOG[id].provider === provider) ?? null;
}

/** What a new key starts on. Mirrors `defaultSharedKeyWho` on the agent computer. */
export function defaultSharedKeyWho(id: SharedKeyId): SharedKeyWho {
  return SHARED_KEY_CATALOG[id].staged ? "approval" : "all";
}

/** Providers an agent can hold a key of its own for (Keychain → Private → Add). */
export const OWN_KEY_PROVIDERS = SHARED_KEY_IDS.flatMap((id) => {
  const ownKey = SHARED_KEY_CATALOG[id].ownKey;
  return ownKey ? [{ provider: SHARED_KEY_CATALOG[id].provider, ...ownKey }] : [];
});

export type ChatAudience =
  | { kind: "everyone" }
  | { kind: "owner" }
  /** The owner plus this many people the agent is shared with. */
  | { kind: "some"; others: number };

export function chatAudienceFor(runVisibility: string, grantees: number): ChatAudience {
  if (runVisibility === "public") return { kind: "everyone" };
  return grantees > 0 ? { kind: "some", others: grantees } : { kind: "owner" };
}

export type SharedKeyAccessAgent = {
  slug: string;
  name: string;
  ownerUserId: string | null;
  ownerName: string | null;
  chat: ChatAudience;
  toolNames: readonly string[];
};

export type SharedKeyAgentRow = {
  slug: string;
  name: string;
  ownerName: string | null;
  isMine: boolean;
  chat: ChatAudience;
  /** "open" = can use it because the key is on All agents. */
  state: "open" | "own" | "approved" | "asked" | "none";
};

export type SharedKeyView = {
  who: SharedKeyWho;
  /** Requests the viewer should see: everyone's for an approver, their own otherwise. */
  asking: number;
  agents: SharedKeyAgentRow[];
};

export type SharedKeyStoredPolicy = Partial<
  Record<SharedKeyId, { who: SharedKeyWho; access: Record<string, SharedKeyStoredState> }>
>;

export type SharedKeyAccessPayload =
  | { supported: false; canManage: boolean }
  | { supported: true; canManage: boolean; keys: Record<SharedKeyId, SharedKeyView> };

function hasOwnKey(id: SharedKeyId, slug: string, secretNames: ReadonlySet<string>): boolean {
  const ownKey = SHARED_KEY_CATALOG[id].ownKey;
  return Boolean(ownKey && secretNames.has(agentScopedRuntimeSecretKey(ownKey.secretKey, slug)));
}

/**
 * Who a key's list covers. A staged key reaches an agent only through its tool.
 * A server-side key can be used by any agent (a voice call runs on OpenAI
 * whatever model the agent chats on), so every agent is listed: one left off
 * could never be approved. Anyone already on the list stays visible, or their
 * approval couldn't be removed after losing the tool.
 */
function coveredAgents(
  id: SharedKeyId,
  agents: readonly SharedKeyAccessAgent[],
  stored: Record<string, SharedKeyStoredState>,
): SharedKeyAccessAgent[] {
  const toolId = SHARED_KEY_CATALOG[id].toolId;
  if (!toolId) return [...agents];
  return agents.filter((agent) => agent.toolNames.includes(toolId) || agent.slug in stored);
}

const STATE_ORDER: Record<SharedKeyAgentRow["state"], number> = {
  asked: 0,
  approved: 1,
  open: 1,
  own: 2,
  none: 3,
};

/**
 * The Keychain's view of every shared key. A member only ever sees their own
 * agents here: other people's agents on a key are an approver's business.
 */
export function buildSharedKeyViews(input: {
  policy: SharedKeyStoredPolicy;
  agents: readonly SharedKeyAccessAgent[];
  secretNames: ReadonlySet<string>;
  viewerId: string;
  canManage: boolean;
}): Record<SharedKeyId, SharedKeyView> {
  const views = {} as Record<SharedKeyId, SharedKeyView>;
  for (const id of SHARED_KEY_IDS) {
    const entry = input.policy[id] ?? { who: defaultSharedKeyWho(id), access: {} };
    const rows = coveredAgents(id, input.agents, entry.access)
      .filter((agent) => input.canManage || agent.ownerUserId === input.viewerId)
      .map((agent): SharedKeyAgentRow => {
        const stored = entry.access[agent.slug];
        const state: SharedKeyAgentRow["state"] = hasOwnKey(id, agent.slug, input.secretNames)
          ? "own"
          : entry.who === "all"
            ? "open"
            : (stored ?? "none");
        return {
          slug: agent.slug,
          name: agent.name,
          ownerName: agent.ownerName,
          isMine: agent.ownerUserId === input.viewerId,
          chat: agent.chat,
          state,
        };
      })
      .sort(
        (a, b) => STATE_ORDER[a.state] - STATE_ORDER[b.state] || a.name.localeCompare(b.name),
      );
    views[id] = {
      who: entry.who,
      asking: rows.filter((row) => row.state === "asked").length,
      agents: rows,
    };
  }
  return views;
}

/**
 * Who "Keep them approved" keeps: every agent the key reaches today, which is
 * all of them on All agents. Agents with their own key don't need it.
 */
export function agentsUsingSharedKey(
  id: SharedKeyId,
  agents: readonly SharedKeyAccessAgent[],
  secretNames: ReadonlySet<string>,
): string[] {
  return coveredAgents(id, agents, {})
    .filter((agent) => !hasOwnKey(id, agent.slug, secretNames))
    .map((agent) => agent.slug);
}

export type SharedKeyChangePlan =
  | { kind: "put"; change: Record<string, unknown> }
  /** Nothing to do: the agent is already where the request wants it. */
  | { kind: "noop" }
  | { kind: "error"; status: number; message: string };

const MANAGERS_ONLY = "only the agent computer owner or admins can change this";

/**
 * Who may make which change. Pure, because this is the only place roles are
 * checked: the agent computer's route trusts whoever holds the gateway secret.
 *
 *   owner / admin   switch a key, approve or remove any agent.
 *   agent's owner   ask for access for their own agent, or cancel that request.
 */
export function planSharedKeyChange(input: {
  body: Record<string, unknown>;
  canManage: boolean;
  userId: string;
  agents: readonly SharedKeyAccessAgent[];
  secretNames: ReadonlySet<string>;
  policy: SharedKeyStoredPolicy;
}): SharedKeyChangePlan {
  const { body, canManage } = input;
  const error = (status: number, message: string): SharedKeyChangePlan => ({ kind: "error", status, message });
  if (!isSharedKeyId(body.key)) return error(400, "unknown shared key");
  const key = body.key;

  if (body.action === "set-who") {
    if (!canManage) return error(403, MANAGERS_ONLY);
    if (body.who === "all") return { kind: "put", change: { action: "set-who", key, who: "all" } };
    if (body.who !== "approval") return error(400, "who must be all or approval");
    const approve =
      body.keep === "keep" ? agentsUsingSharedKey(key, input.agents, input.secretNames) : [];
    return { kind: "put", change: { action: "set-who", key, who: "approval", approve } };
  }

  if (body.action !== "set-agent") return error(400, "unknown action");
  const agent = input.agents.find((row) => row.slug === body.agent);
  if (!agent) return error(404, "agent not found");
  const entry = input.policy[key];
  const who = entry?.who ?? defaultSharedKeyWho(key);
  const current = entry?.access?.[agent.slug] ?? "none";
  const setAgent = (state: string): SharedKeyChangePlan => ({
    kind: "put",
    change: { action: "set-agent", key, agent: agent.slug, state },
  });

  if (body.state === "asked" || body.state === "cancel") {
    if (agent.ownerUserId !== input.userId) {
      return error(403, "only this agent's owner can ask for access");
    }
    if (body.state === "cancel") return current === "asked" ? setAgent("none") : { kind: "noop" };
    if (who !== "approval") return error(409, "this key is open to every agent");
    return current === "none" ? setAgent("asked") : { kind: "noop" };
  }

  if (body.state !== "approved" && body.state !== "none") {
    return error(400, "state must be approved, none, asked or cancel");
  }
  if (!canManage) return error(403, MANAGERS_ONLY);
  return setAgent(body.state);
}
