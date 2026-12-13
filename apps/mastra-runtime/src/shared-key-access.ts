// Stores who may use the shared keys, and removes copies when access ends.
// The rule itself is in shared-key-policy.ts.
//
// The policy lives in the encrypted secret store (its own namespace, never
// mirrored into process.env), not a plain file on the volume: on a computer
// whose command sandbox is off, an agent's commands could otherwise edit the
// file and approve themselves. The gateway-authenticated routes here are called
// by the control plane, which is where roles are checked.

import { access, readdir } from "node:fs/promises";
import { join } from "node:path";

import { Hono } from "hono";

import {
  agentAwsHome,
  agentSfHome,
  agentSupabaseHome,
  agentVercelHome,
  agentCloudflareHome,
  type RuntimeEnv,
} from "./config.js";
import { patchRuntimeSecrets, readRuntimeSecretValues, type RuntimeSecretStore } from "./secrets.js";
import {
  SHARED_KEY_CATALOG,
  SHARED_KEY_IDS,
  activeSharedKeyPolicy,
  agentHasOwnKey,
  isSharedKeyId,
  setActiveSharedKeyPolicy,
  sharedKeyEntry,
  type SharedKeyAgentState,
  type SharedKeyEntry,
  type SharedKeyId,
  type SharedKeyPolicy,
} from "./shared-key-policy.js";
import { clearStagedAwsAuth } from "./tools/aws-cli.js";
import { clearStagedCliToken } from "./tools/cli-token-auth.js";
import { clearStagedAuth } from "./tools/sf-cli.js";

const NAMESPACE = "access";
const RECORD_KEY = "SHARED_KEY_ACCESS";
const AGENT_SLUG_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

type StagedLane = {
  home: (root: string, slug: string) => string;
  /** The file whose presence means the agent holds a copy. */
  file: string;
  clear: (home: string) => Promise<void>;
};

const STAGED_LANES: Partial<Record<SharedKeyId, StagedLane>> = {
  aws: { home: agentAwsHome, file: "credentials", clear: clearStagedAwsAuth },
  salesforce: { home: agentSfHome, file: "authurl", clear: clearStagedAuth },
  supabase: { home: agentSupabaseHome, file: "token", clear: clearStagedCliToken },
  vercel: { home: agentVercelHome, file: "token", clear: clearStagedCliToken },
  cloudflare: { home: agentCloudflareHome, file: "token", clear: clearStagedCliToken },
};

/** Anything unreadable or unknown is dropped, so a bad record can't grant access. */
export function parseSharedKeyPolicy(raw: string | undefined): SharedKeyPolicy {
  if (!raw) return { keys: {} };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    console.warn("[shared-key-access] unreadable policy record; using defaults");
    return { keys: {} };
  }
  const source = parsed as { keys?: unknown; stagedCopiesMigrated?: unknown } | null;
  const keys: SharedKeyPolicy["keys"] = {};
  if (source?.keys && typeof source.keys === "object") {
    for (const [id, value] of Object.entries(source.keys)) {
      if (!isSharedKeyId(id) || !value || typeof value !== "object") continue;
      const entry = value as { who?: unknown; access?: unknown };
      if (entry.who !== "all" && entry.who !== "approval") continue;
      const agentStates: Record<string, SharedKeyAgentState> = {};
      if (entry.access && typeof entry.access === "object") {
        for (const [slug, state] of Object.entries(entry.access)) {
          if (state === "approved" || state === "asked") agentStates[slug] = state;
        }
      }
      keys[id] = { who: entry.who, access: agentStates };
    }
  }
  return { keys, stagedCopiesMigrated: source?.stagedCopiesMigrated === true };
}

async function agentSlugsOnVolume(root: string): Promise<string[]> {
  try {
    const entries = await readdir(join(root, "agents"), { withFileTypes: true });
    return entries
      .filter((entry) => entry.isDirectory() && AGENT_SLUG_RE.test(entry.name))
      .map((entry) => entry.name);
  } catch {
    return [];
  }
}

async function holdsStagedCopy(root: string, lane: StagedLane, slug: string): Promise<boolean> {
  try {
    await access(join(lane.home(root, slug), lane.file));
    return true;
  } catch {
    return false;
  }
}

/** Delete an agent's staged copy, unless what's staged there is its own key. */
async function sweepStagedCopy(root: string, id: SharedKeyId, slug: string): Promise<void> {
  const lane = STAGED_LANES[id];
  if (!lane || agentHasOwnKey(id, slug)) return;
  await lane.clear(lane.home(root, slug));
}

/**
 * The first boot on this version. Staged keys now need approval, but an agent
 * already using one has a copy in its folder and work that depends on it, so it
 * stays approved. An owner or admin can remove it from the Keychain, which also
 * deletes the copy. Only a key that's actually set is written down: any other
 * key starts on its default with nobody approved.
 */
export async function migrateStagedCopies(
  root: string,
  policy: SharedKeyPolicy,
  env: Record<string, string | undefined> = process.env,
): Promise<SharedKeyPolicy> {
  if (policy.stagedCopiesMigrated) return policy;
  const keys = { ...policy.keys };
  const slugs = await agentSlugsOnVolume(root);
  for (const id of SHARED_KEY_IDS) {
    const lane = STAGED_LANES[id];
    const baseKey = SHARED_KEY_CATALOG[id].ownKeyEnv;
    if (!lane || keys[id] || !baseKey || !env[baseKey]?.trim()) continue;
    const agentStates: Record<string, SharedKeyAgentState> = {};
    for (const slug of slugs) {
      if (agentHasOwnKey(id, slug, env)) continue;
      if (await holdsStagedCopy(root, lane, slug)) agentStates[slug] = "approved";
    }
    keys[id] = { who: "approval", access: agentStates };
  }
  return { keys, stagedCopiesMigrated: true };
}

async function savePolicy(
  env: RuntimeEnv,
  store: RuntimeSecretStore,
  policy: SharedKeyPolicy,
): Promise<void> {
  await patchRuntimeSecrets({
    env,
    store,
    namespace: NAMESPACE,
    patch: { [RECORD_KEY]: JSON.stringify(policy) },
    source: "shared-key-access",
  });
  setActiveSharedKeyPolicy(policy);
}

/** Load the policy at boot, before any agent can run. */
export async function initSharedKeyAccess(input: {
  env: RuntimeEnv;
  store: RuntimeSecretStore;
}): Promise<void> {
  const stored = parseSharedKeyPolicy(
    readRuntimeSecretValues(input.store, NAMESPACE)[RECORD_KEY],
  );
  setActiveSharedKeyPolicy(stored);
  if (stored.stagedCopiesMigrated) return;
  await savePolicy(input.env, input.store, await migrateStagedCopies(input.env.root, stored));
}

export type SharedKeyChange =
  | { action: "set-who"; key: SharedKeyId; who: "all" }
  | { action: "set-who"; key: SharedKeyId; who: "approval"; approve: string[] }
  | { action: "set-agent"; key: SharedKeyId; agent: string; state: SharedKeyAgentState | "none" }
  | { action: "forget-agent"; agent: string };

/** Pure: the next policy, plus which staged copies have to go. */
export function applySharedKeyChange(
  policy: SharedKeyPolicy,
  change: SharedKeyChange,
  agentsOnVolume: readonly string[],
): { policy: SharedKeyPolicy; sweep: Array<{ key: SharedKeyId; agent: string }> } {
  const keys = { ...policy.keys };
  const sweep: Array<{ key: SharedKeyId; agent: string }> = [];
  const entryOf = (id: SharedKeyId): SharedKeyEntry => {
    const current = keys[id] ?? sharedKeyEntry(id);
    return { who: current.who, access: { ...current.access } };
  };

  if (change.action === "set-who") {
    if (change.who === "all") {
      // A request has nothing left to ask for. Approvals stay, so switching
      // straight back doesn't lose who was on the list.
      const entry = entryOf(change.key);
      keys[change.key] = {
        who: "all",
        access: Object.fromEntries(
          Object.entries(entry.access).filter(([, state]) => state === "approved"),
        ),
      };
    } else {
      keys[change.key] = {
        who: "approval",
        access: Object.fromEntries(change.approve.map((slug) => [slug, "approved" as const])),
      };
      if (SHARED_KEY_CATALOG[change.key].staged) {
        for (const agent of agentsOnVolume) {
          if (!change.approve.includes(agent)) sweep.push({ key: change.key, agent });
        }
      }
    }
  } else if (change.action === "set-agent") {
    const entry = entryOf(change.key);
    const wasApproved = entry.access[change.agent] === "approved";
    if (change.state === "none") delete entry.access[change.agent];
    else entry.access[change.agent] = change.state;
    keys[change.key] = entry;
    if (wasApproved && change.state !== "approved" && SHARED_KEY_CATALOG[change.key].staged) {
      sweep.push({ key: change.key, agent: change.agent });
    }
  } else {
    // The agent was deleted or changed hands. Approval was given to it and its
    // owner, and a later agent could reuse the slug, so it doesn't carry over.
    for (const id of SHARED_KEY_IDS) {
      const current = keys[id];
      if (current && change.agent in current.access) {
        const remaining = { ...current.access };
        delete remaining[change.agent];
        keys[id] = { who: current.who, access: remaining };
      }
      if (SHARED_KEY_CATALOG[id].staged) sweep.push({ key: id, agent: change.agent });
    }
  }
  return { policy: { ...policy, keys }, sweep };
}

function resolvedPolicyBody() {
  return {
    keys: Object.fromEntries(SHARED_KEY_IDS.map((id) => [id, sharedKeyEntry(id)])),
  };
}

function parseChange(body: unknown): SharedKeyChange | string {
  const input = (body ?? {}) as Record<string, unknown>;
  const slug = (value: unknown): string | null =>
    typeof value === "string" && AGENT_SLUG_RE.test(value) ? value : null;
  if (input.action === "forget-agent") {
    const agent = slug(input.agent);
    return agent ? { action: "forget-agent", agent } : "agent is required";
  }
  if (!isSharedKeyId(input.key)) return "unknown shared key";
  if (input.action === "set-who") {
    if (input.who === "all") return { action: "set-who", key: input.key, who: "all" };
    if (input.who !== "approval") return "who must be all or approval";
    const list = Array.isArray(input.approve) ? input.approve : [];
    const approve = list.map(slug);
    if (approve.some((value) => value === null)) return "approve must list agent slugs";
    return { action: "set-who", key: input.key, who: "approval", approve: approve as string[] };
  }
  if (input.action === "set-agent") {
    const agent = slug(input.agent);
    if (!agent) return "agent is required";
    if (input.state !== "approved" && input.state !== "asked" && input.state !== "none") {
      return "state must be approved, asked or none";
    }
    return { action: "set-agent", key: input.key, agent, state: input.state };
  }
  return "unknown action";
}

/** Mounted behind gateway authentication. The control plane decides who may call it. */
export function sharedKeyAccessRoutes(input: { env: RuntimeEnv; store: RuntimeSecretStore }) {
  const app = new Hono();
  // One change at a time: each reads the policy the last one wrote.
  let queue: Promise<unknown> = Promise.resolve();

  app.get("/", (c) => c.json(resolvedPolicyBody()));

  app.put("/", async (c) => {
    const change = parseChange(await c.req.json().catch(() => null));
    if (typeof change === "string") return c.json({ error: change }, 400);
    const run = queue.then(async () => {
      const slugs = await agentSlugsOnVolume(input.env.root);
      const next = applySharedKeyChange(activeSharedKeyPolicy(), change, slugs);
      // The record goes first: once it's written no new copy can be staged.
      await savePolicy(input.env, input.store, next.policy);
      await Promise.all(
        next.sweep.map(({ key, agent }) => sweepStagedCopy(input.env.root, key, agent)),
      );
    });
    queue = run.catch(() => undefined);
    try {
      await run;
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 500);
    }
    return c.json({ ok: true, ...resolvedPolicyBody() });
  });

  return app;
}
