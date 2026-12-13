// Tells the owner before a LINE Official Account runs out of messages, and the
// moment it has.
//
// Replies are free; pushes count against the account's monthly allowance (200
// on Japan's free plan, and the free and Light plans can't buy more). Once it
// is used up, every counted send fails with a 429, and the person writing in
// sees the typing dots and then nothing. Before this, that failure only reached
// the runtime log.
//
// Two triggers, both after a counted send, because nothing else moves the
// count (sends from LINE Official Account Manager do too, but we can't see
// them):
//   * a send fails with the monthly-limit 429 → alert "out" right away;
//   * a send succeeds → at most once an hour per agent, read the quota, and
//     alert "low" at 80% (or "out" if the count already reached the limit).
//
// The control plane keeps one alert per agent, level and month, so the
// per-process memory here is only there to avoid asking it on every send.
// Everything is best-effort: an alert must never fail, slow or change a send.

import { loadEnv } from "./config.js";
import { LINE_API } from "./line-api.js";
import { callAgentOsApi } from "./tool-http.js";

export const QUOTA_CHECK_INTERVAL_MS = 60 * 60 * 1000;
export const QUOTA_LOW_RATIO = 0.8;
/** Per process; the control plane's month window is the real dedupe. */
const ALERT_COOLDOWN_MS = 6 * 60 * 60 * 1000;
const POST_TIMEOUT_MS = 5_000;

export type LineQuotaLevel = "low" | "out";

export type LineQuota = {
  /** The monthly allowance, or null when the account has no limit set. */
  limit: number | null;
  /** Messages counted this month (LINE says it's approximate). */
  used: number | null;
};

type AgentQuotaState = { checkedAt: number | null; alertedAt: Map<LineQuotaLevel, number> };

const states = new Map<string, AgentQuotaState>();

/** Test seam: forget every agent's timers. */
export function resetLineQuotaState(): void {
  states.clear();
}

function stateFor(agentSlug: string): AgentQuotaState {
  let state = states.get(agentSlug);
  if (!state) {
    state = { checkedAt: null, alertedAt: new Map() };
    states.set(agentSlug, state);
  }
  return state;
}

export type LineQuotaDeps = {
  fetch?: typeof fetch;
  now?: () => number;
  /** Where alerts go; defaults to the control plane. */
  deliver?: (alert: LineQuotaAlert) => Promise<void>;
};

export type LineQuotaAlert = {
  agentSlug: string;
  level: LineQuotaLevel;
  limit: number | null;
  used: number | null;
};

/** `GET /v2/bot/message/quota` + `/quota/consumption`. */
export async function readLineQuota(
  accessToken: string,
  doFetch: typeof fetch = fetch,
): Promise<LineQuota> {
  const read = async (path: string): Promise<Record<string, unknown>> => {
    const response = await doFetch(`${LINE_API}${path}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!response.ok) throw new Error(`LINE ${path} answered HTTP ${response.status}`);
    return ((await response.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  };
  const [quota, consumption] = await Promise.all([
    read("/v2/bot/message/quota"),
    read("/v2/bot/message/quota/consumption"),
  ]);
  return {
    limit: quota.type === "limited" && typeof quota.value === "number" ? quota.value : null,
    used: typeof consumption.totalUsage === "number" ? consumption.totalUsage : null,
  };
}

/** Which alert, if any, a quota reading calls for. Exported for tests. */
export function quotaLevel(quota: LineQuota): LineQuotaLevel | null {
  if (quota.limit === null || quota.limit <= 0 || quota.used === null) return null;
  if (quota.used >= quota.limit) return "out";
  if (quota.used >= quota.limit * QUOTA_LOW_RATIO) return "low";
  return null;
}

/**
 * Note the outcome of a counted send (push or multicast). Returns the work so
 * tests can await it; callers fire and forget.
 */
export function noteLineCountedSend(
  agentSlug: string,
  accessToken: string,
  outcome: "sent" | "monthly_limit",
  deps: LineQuotaDeps = {},
): Promise<void> {
  const now = (deps.now ?? Date.now)();
  const state = stateFor(agentSlug);
  const deliver = deps.deliver ?? deliverToControlPlane;

  const alert = (level: LineQuotaLevel, quota: LineQuota): Promise<void> => {
    const last = state.alertedAt.get(level);
    if (last !== undefined && now - last < ALERT_COOLDOWN_MS) return Promise.resolve();
    // Claimed before awaiting: concurrent sends would otherwise each alert.
    state.alertedAt.set(level, now);
    return deliver({ agentSlug, level, limit: quota.limit, used: quota.used });
  };

  if (outcome === "monthly_limit") {
    // The 429 is proof enough; read the numbers for the message if we can.
    return readLineQuota(accessToken, deps.fetch)
      .catch((): LineQuota => ({ limit: null, used: null }))
      .then((quota) => alert("out", quota))
      .catch((err) => console.warn(`[line-quota] ${agentSlug}: out-of-messages alert failed`, err));
  }

  if (state.checkedAt !== null && now - state.checkedAt < QUOTA_CHECK_INTERVAL_MS) {
    return Promise.resolve();
  }
  state.checkedAt = now;
  return readLineQuota(accessToken, deps.fetch)
    .then((quota) => {
      const level = quotaLevel(quota);
      return level ? alert(level, quota) : undefined;
    })
    .catch((err) => console.warn(`[line-quota] ${agentSlug}: quota check failed`, err));
}

async function deliverToControlPlane(alert: LineQuotaAlert): Promise<void> {
  const env = loadEnv();
  const summary = `${alert.agentSlug}: LINE messages ${alert.level} (${alert.used ?? "?"} of ${alert.limit ?? "?"})`;
  if (!env.agentOsApiUrl) {
    console.warn(`[line-quota] ${summary} — no APP_URL, owner not notified`);
    return;
  }
  console.warn(`[line-quota] ${summary} — notifying the agent's owner`);
  const res = await callAgentOsApi(
    `${env.agentOsApiUrl}/api/runtime/line/quota-alert`,
    env.gatewaySecret,
    {
      tenantId: env.tenantId,
      agentSlug: alert.agentSlug,
      level: alert.level,
      limit: alert.limit,
      used: alert.used,
    },
    { timeoutMs: POST_TIMEOUT_MS },
  );
  if (!res.ok) {
    console.warn(`[line-quota] control plane answered HTTP ${res.status}`);
  }
}
