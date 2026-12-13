/**
 * Push the authoritative agent roster into a freshly provisioned runtime and
 * make sure it actually stuck.
 *
 * The runtime self-seeds a default roster (`agents.json`: leader + random-slug
 * workers) on first boot. Our `PUT /admin/agents` upserts by slug, so after the
 * push we prune every runtime agent that isn't in the seeded set, then read the
 * roster back and compare.
 *
 * Why verify at all: on 2026-09-08 (one customer's agent computer) the create-time rollout
 * left two pods serving the same URL for ~26s, each with its own self-seeded
 * roster. The seed PUT and the prune landed on the pod that was killed seconds
 * later; the survivor never saw the push and the workspace opened with
 * `リーダー` + `新人 1..5` and no 管理者 / Agent Manager / Project Manager.
 * The cloud driver's create path now boots the pod exactly once (all spec changes
 * land before scale 0 → 1), and this module is the belt to that brace: a
 * roster that doesn't match — immediately, or after a short settle — is pushed
 * again, and a roster that never matches fails the stage instead of shipping a
 * wrong workspace.
 *
 * SDK-free and dependency-injected so it is unit-tested without a runtime.
 */

export type SeedRosterOptions = {
  runtimeUrl: string;
  gatewaySecret: string;
  /** Rows in the shape `PUT /admin/agents` accepts; each must carry a `slug`. */
  agents: Record<string, unknown>[];
  tenantId: string;
  /** Push + verify rounds before giving up. */
  attempts?: number;
  /** Pause between rounds. */
  retryDelayMs?: number;
  /**
   * After a roster matches, wait this long and read it once more — a pod that
   * is about to be replaced answers correctly right up to the moment it dies.
   */
  settleMs?: number;
  requestTimeoutMs?: number;
};

export type SeedRosterDeps = {
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  log?: Pick<Console, "info" | "warn">;
};

export type SeedRosterResult =
  | { ok: true; attempts: number; pruned: string[] }
  | { ok: false; attempts: number; error: string };

const DEFAULT_ATTEMPTS = 3;
const DEFAULT_RETRY_DELAY_MS = 5_000;
const DEFAULT_SETTLE_MS = 10_000;
const DEFAULT_REQUEST_TIMEOUT_MS = 60_000;

/** Slugs the seed carries — the roster the runtime must end up with, exactly. */
export function seededSlugs(agents: Record<string, unknown>[]): Set<string> {
  return new Set(
    agents
      .map((agent) => agent.slug)
      .filter((slug): slug is string => typeof slug === "string" && slug.length > 0),
  );
}

/** Human-readable difference between the roster we want and the one we got. */
export function describeRosterDrift(expected: Set<string>, actual: Set<string>): string | null {
  const missing = [...expected].filter((slug) => !actual.has(slug)).sort();
  const extra = [...actual].filter((slug) => !expected.has(slug)).sort();
  if (missing.length === 0 && extra.length === 0) return null;
  const parts: string[] = [];
  if (missing.length) parts.push(`missing ${missing.join(", ")}`);
  if (extra.length) parts.push(`unexpected ${extra.join(", ")}`);
  return parts.join("; ");
}

export async function pushSeedRoster(
  options: SeedRosterOptions,
  deps: SeedRosterDeps = {},
): Promise<SeedRosterResult> {
  const fetchImpl = deps.fetch ?? fetch;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const log = deps.log ?? console;
  const attempts = Math.max(1, options.attempts ?? DEFAULT_ATTEMPTS);
  const retryDelayMs = options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
  const settleMs = options.settleMs ?? DEFAULT_SETTLE_MS;
  const requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  const base = options.runtimeUrl.replace(/\/+$/, "");
  const headers = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${options.gatewaySecret}`,
    "X-Mastra-Auth": options.gatewaySecret,
  };
  const expected = seededSlugs(options.agents);
  const prefix = `[runtime-provisioning] ${options.tenantId}`;

  const listRoster = async (): Promise<Set<string>> => {
    const res = await fetchImpl(`${base}/admin/editor/agents`, {
      headers,
      cache: "no-store",
      signal: AbortSignal.timeout(requestTimeoutMs),
    });
    if (!res.ok) {
      throw new Error(`runtime agent list failed (${res.status}): ${(await res.text()).slice(0, 500)}`);
    }
    const body = (await res.json()) as { agents?: { slug?: unknown }[] };
    return new Set(
      (body.agents ?? [])
        .map((agent) => agent.slug)
        .filter((slug): slug is string => typeof slug === "string"),
    );
  };

  const pruned: string[] = [];
  let lastError = "roster was never pushed";

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const put = await fetchImpl(`${base}/admin/agents`, {
        method: "PUT",
        headers,
        body: JSON.stringify({ agents: options.agents }),
        cache: "no-store",
        signal: AbortSignal.timeout(requestTimeoutMs),
      });
      if (!put.ok) {
        throw new Error(`runtime agent seed failed (${put.status}): ${(await put.text()).slice(0, 500)}`);
      }

      // Drop whatever the runtime self-seeded on boot that isn't in our push, so
      // the workspace shows exactly the seeded agents (no duplicate workers).
      const stale = [...(await listRoster())].filter((slug) => !expected.has(slug));
      for (const slug of stale) {
        const res = await fetchImpl(`${base}/admin/editor/agents/${encodeURIComponent(slug)}`, {
          method: "DELETE",
          headers,
          cache: "no-store",
          signal: AbortSignal.timeout(requestTimeoutMs),
        });
        if (!res.ok) {
          throw new Error(`prune of '${slug}' failed (${res.status}): ${(await res.text()).slice(0, 300)}`);
        }
        pruned.push(slug);
      }
      if (stale.length > 0) {
        log.info(`${prefix} pruned ${stale.length} self-seeded agent(s) after roster push: ${stale.join(", ")}`);
      }

      // Read the roster back — twice. The second read, after a settle pause, is
      // what catches a push that landed on a pod about to be replaced.
      let drift = describeRosterDrift(expected, await listRoster());
      if (!drift && settleMs > 0) {
        await sleep(settleMs);
        drift = describeRosterDrift(expected, await listRoster());
      }
      if (!drift) return { ok: true, attempts: attempt, pruned };
      lastError = `runtime roster differs from the seed after push: ${drift}`;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }

    log.warn(`${prefix} agent seed attempt ${attempt}/${attempts} did not stick: ${lastError}`);
    if (attempt < attempts && retryDelayMs > 0) await sleep(retryDelayMs);
  }

  return { ok: false, attempts, error: `${lastError} (after ${attempts} attempt${attempts === 1 ? "" : "s"})` };
}
