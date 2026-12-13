import type { RuntimeEnv } from "../config.js";
import { patchRuntimeSecrets, type RuntimeSecretStore } from "../secrets.js";
import { INSTAGRAM_GRAPH_HOST, INSTAGRAM_SECRET_KEYS, instagramSecretName, type FetchLike } from "./instagram-api.js";

/**
 * Keeps each agent's Instagram token alive. A token from Meta's App Dashboard
 * lasts 60 days, and Instagram renews one (`GET /refresh_access_token`,
 * `grant_type=ig_refresh_token`, no app secret needed) once it is at least 24
 * hours old and not yet expired; the renewed token lasts 60 days from then.
 * An expired token can't be renewed: the person generates a new one.
 *
 * So the agent computer renews a token a week after it was last written,
 * whenever the agent uses Instagram (`ensureFreshInstagramToken`, before every
 * instagram_* call) and in a sweep every 12 hours while the computer is awake
 * (`initInstagramTokens`). A computer asleep for 60 days straight loses the
 * connection; the tools' 190 error then sends the person to the token step.
 *
 * The renewed token is written into the encrypted secret store in place (the
 * same `patchRuntimeSecrets` the control plane's connect goes through, as
 * Slack's token rotation does in slack-config.ts), so a restart keeps it and
 * the control plane's card reads its `updatedAt` as "renewed".
 */

const NAMESPACE = "catalog";
/** Renew once the stored token is this old. Well inside 60 days, past Meta's 24-hour floor. */
export const INSTAGRAM_RENEW_AFTER_MS = 7 * 24 * 60 * 60 * 1000;
const SWEEP_EVERY_MS = 12 * 60 * 60 * 1000;
const FIRST_SWEEP_AFTER_MS = 5 * 60 * 1000;
const TOKEN_KEY_RE = new RegExp(`^${INSTAGRAM_SECRET_KEYS.token}__[A-Z0-9_]+$`);

type Deps = { env: RuntimeEnv; store: RuntimeSecretStore; fetchImpl?: FetchLike; now?: () => number };

let deps: Deps | null = null;
let sweepTimer: ReturnType<typeof setInterval> | null = null;
const inFlight = new Map<string, Promise<RenewOutcome>>();

export type RenewOutcome = "renewed" | "not-due" | "missing" | "failed";

/** Called once at boot (server.ts). Tests pass their own store and clock and skip the timers. */
export function initInstagramTokens(input: Deps, options: { sweep?: boolean } = {}): void {
  deps = input;
  if (options.sweep === false || sweepTimer) return;
  const first = setTimeout(() => void sweepInstagramTokens(), FIRST_SWEEP_AFTER_MS);
  first.unref?.();
  sweepTimer = setInterval(() => void sweepInstagramTokens(), SWEEP_EVERY_MS);
  sweepTimer.unref?.();
}

/** Test hook. */
export function resetInstagramTokensForTest(): void {
  deps = null;
  inFlight.clear();
  if (sweepTimer) clearInterval(sweepTimer);
  sweepTimer = null;
}

/** Is a token written at `updatedAt` due for renewal at `now`? Pure. */
export function instagramTokenDue(updatedAt: string | undefined, now: number): boolean {
  const written = updatedAt ? Date.parse(updatedAt) : Number.NaN;
  // A record with no readable time is renewed: renewing early is harmless,
  // letting it lapse is not.
  if (!Number.isFinite(written)) return true;
  return now - written >= INSTAGRAM_RENEW_AFTER_MS;
}

/** Renew this agent's token if it is due. Never throws: a failed renewal leaves the old token in place. */
export async function ensureFreshInstagramToken(agentSlug: string): Promise<RenewOutcome> {
  return renewInstagramTokenKey(instagramSecretName(INSTAGRAM_SECRET_KEYS.token, agentSlug));
}

export async function sweepInstagramTokens(): Promise<Record<string, RenewOutcome>> {
  const records = deps?.store.payload.records[NAMESPACE] ?? {};
  const out: Record<string, RenewOutcome> = {};
  for (const key of Object.keys(records)) {
    if (TOKEN_KEY_RE.test(key)) out[key] = await renewInstagramTokenKey(key);
  }
  return out;
}

function renewInstagramTokenKey(key: string): Promise<RenewOutcome> {
  const running = inFlight.get(key);
  if (running) return running;
  const run = renewNow(key).finally(() => inFlight.delete(key));
  inFlight.set(key, run);
  return run;
}

async function renewNow(key: string): Promise<RenewOutcome> {
  const current = deps;
  if (!current) return "missing";
  const record = current.store.payload.records[NAMESPACE]?.[key];
  if (!record?.value) return "missing";
  const now = (current.now ?? Date.now)();
  if (!instagramTokenDue(record.updatedAt, now)) return "not-due";
  const url = new URL(`${INSTAGRAM_GRAPH_HOST}/refresh_access_token`);
  url.searchParams.set("grant_type", "ig_refresh_token");
  url.searchParams.set("access_token", record.value);
  try {
    const response = await (current.fetchImpl ?? fetch)(url.toString(), {
      method: "GET",
      signal: AbortSignal.timeout(15_000),
    });
    const body = (await response.json().catch(() => ({}))) as {
      access_token?: unknown;
      expires_in?: unknown;
      error?: { message?: unknown; code?: unknown };
    };
    const token = typeof body.access_token === "string" ? body.access_token.trim() : "";
    if (!response.ok || !token) {
      const reason = typeof body.error?.message === "string" ? body.error.message : `HTTP ${response.status}`;
      console.warn(`[instagram-token] renewal failed for ${key}: ${reason}`);
      return "failed";
    }
    // The store may have changed while the call was out (a reconnect, a
    // disconnect): only replace the token this renewal started from.
    if (current.store.payload.records[NAMESPACE]?.[key]?.value !== record.value) return "not-due";
    const expiresIn = typeof body.expires_in === "number" && body.expires_in > 0 ? body.expires_in : 60 * 24 * 60 * 60;
    await patchRuntimeSecrets({
      env: current.env,
      store: current.store,
      namespace: NAMESPACE,
      patch: { [key]: token },
      source: `instagram-renewed:${new Date(now + expiresIn * 1000).toISOString()}`,
    });
    return "renewed";
  } catch (error) {
    console.warn(`[instagram-token] renewal errored for ${key}:`, error instanceof Error ? error.message : error);
    return "failed";
  }
}
