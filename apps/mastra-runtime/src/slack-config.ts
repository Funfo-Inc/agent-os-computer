// Slack App-Configuration credentials: per agent, with an opt-in workspace default.
//
// WHY THE OPERATOR PASTES ONE AT ALL. Slack's Apps Configuration API
// (`apps.manifest.create`, the only way to mint an app programmatically)
// authenticates with an App Configuration token and nothing else — there is no
// OAuth grant that yields one. Those tokens belong to the Slack workspace that
// generated them, and every app minted with them is created IN that workspace;
// while undistributed, a Slack app can only be installed where it was created.
// An Agent OS-global pair would therefore mint each agent's app inside Agent OS's own
// Slack, which no tenant could install without someone clicking "Activate
// Public Distribution" on every minted app (no manifest field, no API for it).
//
// TWO SLOTS, ONE PRECEDENCE. An agent mints with its OWN pair when it has one
// (`SLACK_APP_CONFIG_TOKEN__<SLUG>` / `..._REFRESH_TOKEN__<SLUG>`, from that
// agent's Slack card), and otherwise falls back to the workspace default (the
// bare `SLACK_APP_CONFIG_TOKEN` / `SLACK_APP_CONFIG_REFRESH_TOKEN`, set in
// workspace settings). No workspace default set → the agent is unconfigured and
// the connect asks for a token. Per-agent always wins; the workspace slot is a
// convenience the operator opts into, never something an agent inherits by
// accident.
//
// WHAT THE CHOICE COSTS. Slack config tokens are workspace-scoped, not
// app-scoped — a token can manage ANY app in the Slack workspace that issued
// it, and Slack offers no way to narrow one. So per-agent pairs are not a
// Slack-enforced boundary; what they buy is least privilege in this code path
// (a register only ever holds the one agent's token), per-agent revocation,
// and — the bug that forced the split — no cross-agent chain burning: refresh
// tokens are single-use, so two agents rotating ONE chain invalidate each
// other. That last hazard is handled for the shared slot too, by serializing on
// the CHAIN rather than on the caller (see `rotationChains`), so a workspace
// default is safe to share; it is the blast radius, not correctness, that the
// operator is trading away.
//
// WHERE IT LIVES. The runtime secret store (encrypted, on the tenant volume) —
// NOT `process.env`, unlike the Lark/LINE creds: nothing reads these from the
// environment (the register flow reads them straight from the store), and a
// chain that can create and delete Slack apps has no business in an env that
// tool calls read.
//
// ROTATION. Refresh tokens are single-use: every rotation returns a fresh
// access+refresh pair and kills the one it consumed. Rotation happens through
// this module, serialized per chain, and every rotation persists back into the
// SAME slot it came from — rotating the workspace chain must not silently mint
// a per-agent pair, or the agent would stop tracking the shared token. The pair
// is deliberately NOT handed to the legacy `SlackProvider`: two rotation owners
// on one single-use chain guarantee one of them ends up with a dead token. The
// provider keeps serving pre-migration installs from its own storage-restored
// chain; new app minting is exclusively the register flow's.

import { slackSecretKeys } from "./channels.js";
import type { RuntimeEnv } from "./config.js";
import {
  listRuntimeSecretStatuses,
  patchRuntimeSecrets,
  readRuntimeSecretValues,
  type RuntimeSecretStore,
} from "./secrets.js";

/** The workspace-default slot — the bare, un-suffixed keys. */
const WORKSPACE_TOKEN_KEY = "SLACK_APP_CONFIG_TOKEN";
const WORKSPACE_REFRESH_TOKEN_KEY = "SLACK_APP_CONFIG_REFRESH_TOKEN";
// Serialization key for the shared chain; agent chains serialize on their
// slug, and a slug (kebab-case) can never contain a colon.
const WORKSPACE_OWNER = "slack-config:workspace";

const ROTATE_URL = "https://slack.com/api/tooling.tokens.rotate";
const SLACK_TIMEOUT_MS = 15_000;

/** An App-Configuration pair as stored here. */
export type SlackConfigSeed = {
  /** Short-lived (~12h) access token. Optional — rotation derives a fresh one. */
  token: string | null;
  refreshToken: string;
};

/**
 * Where one chain lives. Everything below reads, rotates and writes back
 * through a slot, so the workspace default and a per-agent pair are the same
 * code path with different keys — and a rotation can never land in the wrong
 * slot.
 */
type ChainSlot = {
  tokenKey: string;
  refreshKey: string;
  /** Serialization identity: two callers on the same chain share one lock. */
  owner: string;
  scope: "agent" | "workspace";
};

/** Who a caller is asking about: one agent, or the workspace default itself. */
export type SlackConfigScope = { kind: "agent"; agentSlug: string } | { kind: "workspace" };

function agentSlot(agentSlug: string): ChainSlot {
  const keys = slackSecretKeys(agentSlug);
  return {
    tokenKey: keys.configToken,
    refreshKey: keys.configRefreshToken,
    owner: agentSlug,
    scope: "agent",
  };
}

function workspaceSlot(): ChainSlot {
  return {
    tokenKey: WORKSPACE_TOKEN_KEY,
    refreshKey: WORKSPACE_REFRESH_TOKEN_KEY,
    owner: WORKSPACE_OWNER,
    scope: "workspace",
  };
}

function slotFor(scope: SlackConfigScope): ChainSlot {
  return scope.kind === "agent" ? agentSlot(scope.agentSlug) : workspaceSlot();
}

function readSlot(store: RuntimeSecretStore, slot: ChainSlot): SlackConfigSeed | null {
  const values = readRuntimeSecretValues(store, "slack");
  const refreshToken = values[slot.refreshKey];
  if (!refreshToken) return null;
  return { token: values[slot.tokenKey] ?? null, refreshToken };
}

/**
 * The chain an agent actually mints with — its own if it has one, else the
 * workspace default, else nothing. This is the precedence rule, in one place.
 */
function resolveChainForAgent(
  store: RuntimeSecretStore,
  agentSlug: string,
): { slot: ChainSlot; seed: SlackConfigSeed } | null {
  const own = agentSlot(agentSlug);
  const ownSeed = readSlot(store, own);
  if (ownSeed) return { slot: own, seed: ownSeed };
  const shared = workspaceSlot();
  const sharedSeed = readSlot(store, shared);
  if (sharedSeed) return { slot: shared, seed: sharedSeed };
  return null;
}

function requireChainForAgent(
  store: RuntimeSecretStore,
  agentSlug: string,
): { slot: ChainSlot; seed: SlackConfigSeed } {
  const resolved = resolveChainForAgent(store, agentSlug);
  if (!resolved) {
    throw new SlackConfigError(
      "not_configured",
      "this agent has no Slack App Configuration token, and this agent computer has no default one",
    );
  }
  return resolved;
}

/** Returned by a rotation pass whose chain changed under it — see the caller. */
const CHAIN_MOVED = Symbol("slack-config:chain-moved");

/** The pair backing this scope, ignoring fallback. Exported for tests. */
export function readSlackConfigSeed(
  store: RuntimeSecretStore,
  scope: SlackConfigScope,
): SlackConfigSeed | null {
  return readSlot(store, slotFor(scope));
}

function slotUpdatedAt(store: RuntimeSecretStore, slot: ChainSlot): string | null {
  const statuses = listRuntimeSecretStatuses(store, "slack").filter(
    (status) => status.key === slot.tokenKey || status.key === slot.refreshKey,
  );
  const stamps = statuses.map((status) => status.updatedAt).sort();
  return stamps.length ? stamps[stamps.length - 1]! : null;
}

export type SlackConfigStatus = {
  /** Can this agent mint at all — from its own pair or the workspace default. */
  configured: boolean;
  /** When the pair actually backing it was last written (not each self-rotation). */
  updatedAt: string | null;
  /**
   * Which slot answers for this agent:
   * - `agent` — its own pasted pair
   * - `workspace` — falling back to the workspace default
   * - `null` — neither exists; connect will ask for a token
   */
  source: "agent" | "workspace" | null;
  /** Whether a workspace default exists at all, so the UI can explain the fallback. */
  workspaceConfigured: boolean;
};

export function slackConfigStatus(
  store: RuntimeSecretStore,
  agentSlug: string,
): SlackConfigStatus {
  const resolved = resolveChainForAgent(store, agentSlug);
  const workspaceConfigured = Boolean(readSlot(store, workspaceSlot()));
  if (!resolved) {
    return { configured: false, updatedAt: null, source: null, workspaceConfigured };
  }
  return {
    configured: true,
    updatedAt: slotUpdatedAt(store, resolved.slot),
    source: resolved.slot.scope,
    workspaceConfigured,
  };
}

export type WorkspaceSlackConfigStatus = {
  configured: boolean;
  updatedAt: string | null;
};

/** The workspace default on its own terms — what the settings card renders. */
export function workspaceSlackConfigStatus(
  store: RuntimeSecretStore,
): WorkspaceSlackConfigStatus {
  const slot = workspaceSlot();
  const seed = readSlot(store, slot);
  return { configured: Boolean(seed), updatedAt: seed ? slotUpdatedAt(store, slot) : null };
}

type RotateResponse = {
  ok: boolean;
  error?: string;
  token?: string;
  refresh_token?: string;
  exp?: number;
};

export class SlackConfigError extends Error {
  constructor(
    readonly code: "not_configured" | "invalid_refresh_token" | "rotation_failed",
    message: string,
  ) {
    super(message);
  }
}

/**
 * Exchange a refresh token for a fresh pair. Doubles as validation: a typo'd
 * or already-consumed token fails here, before anything is persisted.
 *
 * The rotation CONSUMES the passed token, so the caller must persist and use
 * what comes back — reusing the consumed token would break the chain.
 */
async function rotateSlackConfigTokens(refreshToken: string): Promise<SlackConfigSeed> {
  let data: RotateResponse;
  try {
    const res = await fetch(ROTATE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ refresh_token: refreshToken }),
      signal: AbortSignal.timeout(SLACK_TIMEOUT_MS),
    });
    data = (await res.json()) as RotateResponse;
  } catch (err) {
    throw new SlackConfigError(
      "rotation_failed",
      `could not reach Slack to verify the token: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (!data.ok || !data.token || !data.refresh_token) {
    if (data.error === "invalid_refresh_token") {
      throw new SlackConfigError(
        "invalid_refresh_token",
        'Slack rejected this refresh token. App Configuration refresh tokens are single-use — generate a fresh pair at https://api.slack.com/apps > "Your App Configuration Tokens" and paste it again.',
      );
    }
    throw new SlackConfigError(
      "rotation_failed",
      `Slack rejected the token: ${data.error ?? "unknown_error"}`,
    );
  }
  return { token: data.token, refreshToken: data.refresh_token };
}

async function persistSeed(
  deps: { env: RuntimeEnv; store: RuntimeSecretStore },
  slot: ChainSlot,
  seed: SlackConfigSeed,
): Promise<void> {
  await patchRuntimeSecrets({
    env: deps.env,
    store: deps.store,
    namespace: "slack",
    patch: {
      // null clears the key, so a rotation that returned no access token drops
      // the stale one rather than storing an empty secret.
      [slot.tokenKey]: seed.token || null,
      [slot.refreshKey]: seed.refreshToken,
    },
    source: "slack-config",
  });
}

// Rotations are serialized per CHAIN, not per caller: two concurrent calls on
// one stored refresh token would race Slack, and the loser's "fresh" pair would
// be the one the winner just consumed — a broken chain the operator can only
// fix by re-pasting. Keying by `slot.owner` means two agents sharing the
// workspace default queue behind each other (correct), while agents on their
// own pairs never wait on one another.
const rotationChains = new Map<string, Promise<unknown>>();

function serialize<T>(owner: string, run: () => Promise<T>): Promise<T> {
  const previous = rotationChains.get(owner) ?? Promise.resolve();
  const result = previous.then(run, run);
  // The chain promise never rejects (errors surface per-caller).
  rotationChains.set(
    owner,
    result.catch(() => undefined),
  );
  return result;
}

/**
 * A currently-valid App-Configuration ACCESS token for the Slack Web API, for
 * whichever chain backs this agent (its own, else the workspace default).
 *
 * Access tokens live ~12h, so the stored one usually works; callers that get
 * `token_expired` / `invalid_auth` back from Slack retry once with
 * `forceRotate`, which burns that chain's refresh token for a fresh pair and
 * persists it back into the same slot.
 */
export async function getSlackConfigAccessToken(
  deps: { env: RuntimeEnv; store: RuntimeSecretStore },
  agentSlug: string,
  options?: { forceRotate?: boolean },
): Promise<string> {
  // Which chain answers decides which lock to queue on, so it is read before
  // the lock — but a save can land while we wait, so it is read again inside
  // and the pass is retried if the answer moved. Bounded to two passes: the
  // only move possible is "fell back to workspace" → "has its own pair", and
  // that is stable once it has happened.
  for (let attempt = 0; ; attempt += 1) {
    const picked = requireChainForAgent(deps.store, agentSlug);
    const result = await serialize(
      picked.slot.owner,
      async (): Promise<string | typeof CHAIN_MOVED> => {
        const resolved = requireChainForAgent(deps.store, agentSlug);
        if (attempt === 0 && resolved.slot.owner !== picked.slot.owner) return CHAIN_MOVED;
        const { slot, seed } = resolved;
        if (seed.token && !options?.forceRotate) return seed.token;
        const rotated = await rotateSlackConfigTokens(seed.refreshToken);
        await persistSeed(deps, slot, rotated);
        return rotated.token!;
      },
    );
    if (result !== CHAIN_MOVED) return result;
  }
}

/**
 * Validate a pasted pair and persist the rotated result into this scope's slot.
 * The register flow reads it from the store on demand, so a save takes effect
 * immediately — no runtime restart, no provider hand-off.
 *
 * Saving for an agent shadows the workspace default for that agent only;
 * saving for the workspace changes nothing for agents that have their own.
 */
export async function saveSlackConfig(deps: {
  env: RuntimeEnv;
  store: RuntimeSecretStore;
  scope: SlackConfigScope;
  refreshToken: string;
}): Promise<void> {
  const slot = slotFor(deps.scope);
  // Serialized on the target chain: a save races the same Slack rotation
  // endpoint as a register, and the workspace slot has many potential writers.
  await serialize(slot.owner, async () => {
    const rotated = await rotateSlackConfigTokens(deps.refreshToken);
    await persistSeed(deps, slot, rotated);
  });
}

/**
 * Forget one scope's pair. An agent's removal drops only that agent's pair — it
 * then falls back to the workspace default if one exists. Removing the
 * workspace default leaves per-agent pairs untouched; agents that were relying
 * on the fallback become unconfigured and their next connect asks for a token.
 *
 * Existing Slack installs keep working either way (their bot tokens are
 * separate credentials); what stops is minting — no new app, and no manifest
 * update on re-connect.
 */
export async function clearSlackConfig(deps: {
  env: RuntimeEnv;
  store: RuntimeSecretStore;
  scope: SlackConfigScope;
}): Promise<void> {
  const slot = slotFor(deps.scope);
  await patchRuntimeSecrets({
    env: deps.env,
    store: deps.store,
    namespace: "slack",
    patch: { [slot.tokenKey]: null, [slot.refreshKey]: null },
    source: "slack-config",
  });
}
