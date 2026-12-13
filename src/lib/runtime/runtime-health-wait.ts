/**
 * Wait for an agent computer to answer `/health`.
 *
 * Unlike a retired provider's preview-link probe, the cloud host's URL is stable. A
 * transient 502 just means the container is still booting (image pull + cold
 * start), so we keep retrying until the timeout.
 *
 * After an image swap or a plan change on a SERVING service, though, the old
 * container keeps answering until the cloud host stops it — the volume attaches to
 * one container at a time, so the new one only starts once the old one is
 * gone. "First 200 wins" therefore passed on the OLD container within seconds:
 * a new image that never booted was recorded as a success, never rolled back,
 * and the fleet rollout moved on to the next tenant. Seen on one agent computer
 * on 2026-11-02: recorded as updated at 13:10, old container stopped at
 * 13:11:06, new one answering at 13:12:47.
 *
 * `bootedAfter` closes that gap: an answer only counts when its `uptime` says
 * the process started after the swap was requested. Both instants are read on
 * this machine's clock (`askedAt - uptime`), so the two machines' clocks are
 * never compared, and measuring from when the request was SENT makes network
 * latency err toward rejecting an old container, never toward accepting one.
 *
 * The time the provider takes to START the new container (pull the image,
 * attach the volume, find a machine) is not the image's fault, and it is not
 * bounded: on 2026-11-18 one computer's new container sat 8 minutes before its
 * entrypoint ran, where it usually takes 20–80 s. The wait gave up at 360 s,
 * the rollout rolled back a container that started 2 minutes later, and the
 * rollback sat 5 minutes the same way. `containerStarted` lets the caller ask
 * the provider when the wait would give up: while the new container has not
 * started, the wait goes on up to `maxWaitMs`, and a container that starts
 * late still gets `lateStartGraceMs` to boot. Ending while it still has not
 * started, or before a late starter had that boot time, throws
 * `RuntimeStillStartingError`, so the caller can tell "it never got a fair
 * start" from "it started and did not come online".
 *
 * Kept free of the SDK so the loop is unit-tested; `client.ts` calls it.
 */

export type RuntimeHealthWaitOptions = {
  /**
   * Epoch ms. When set, only an answer from a process that started after this
   * instant counts — pass the moment just before the redeploy was requested.
   */
  bootedAfter?: number;
  /**
   * Asked when the wait would otherwise give up: has the provider started the
   * new container? `false` (not yet) extends the wait, up to `maxWaitMs`;
   * `true` or `null` (started, or can't tell) gives up as before, unless it
   * started during an extension, which earns it `lateStartGraceMs`.
   */
  containerStarted?: () => Promise<boolean | null>;
  /** Cap on the whole wait, extensions included. Defaults to `timeoutMs`: no extension. */
  maxWaitMs?: number;
  /** Boot time given to a container the provider started after the normal deadline. */
  lateStartGraceMs?: number;
  /** How often to ask `containerStarted` while the wait is extended. */
  containerPollMs?: number;
  pollMs?: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
};

/**
 * The wait ran out while the provider still had not started the new container,
 * or before a container it started late had its boot time.
 */
export class RuntimeStillStartingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RuntimeStillStartingError";
  }
}

export function isRuntimeStillStartingError(err: unknown): err is RuntimeStillStartingError {
  return err instanceof Error && err.name === "RuntimeStillStartingError";
}

/**
 * Has the provider started the container created for a change requested at
 * `requestedAt`? Takes the service's newest container. False while there is
 * none yet, while the newest is still the one from before the change (the old
 * container is stopping and the new one isn't created), and while the new one
 * is being staged or started. Null when the provider couldn't be read.
 */
export function containerStartedSince(
  newest: { status: string; createdAtMs: number } | null | undefined,
  requestedAt: number,
): boolean | null {
  if (newest === undefined) return null;
  if (newest === null) return false;
  // Provider timestamps have second resolution and another machine's clock.
  if (newest.createdAtMs < requestedAt - 5_000) return false;
  return !(newest.status === "TASK_STAGING" || newest.status === "TASK_STARTING");
}

export type BootVerdict = "fresh" | "previous" | "unknown";

/**
 * Did the process behind this `/health` answer start after `bootedAfter`?
 * "unknown" when the answer carries no usable `uptime` (seconds since the
 * process started; every agent computer image reports it).
 */
export function bootVerdict(body: unknown, askedAt: number, bootedAfter: number): BootVerdict {
  const uptime =
    body && typeof body === "object" ? (body as { uptime?: unknown }).uptime : undefined;
  if (typeof uptime !== "number" || !Number.isFinite(uptime) || uptime < 0) return "unknown";
  return askedAt - uptime * 1000 > bootedAfter ? "fresh" : "previous";
}

export async function waitForRuntimeHealth(
  healthUrl: string,
  gatewaySecret: string,
  timeoutMs = 180_000,
  opts: RuntimeHealthWaitOptions = {},
): Promise<void> {
  const {
    bootedAfter,
    containerStarted,
    maxWaitMs = timeoutMs,
    lateStartGraceMs = 180_000,
    containerPollMs = 20_000,
    pollMs = 2_000,
    fetchImpl = fetch,
    now = Date.now,
    sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
  } = opts;
  const started = now();
  const hardDeadline = started + Math.max(timeoutMs, maxWaitMs);
  let deadline = started + timeoutMs;
  let lastError = "not attempted";
  // Set once the provider has said the new container hadn't started; true at
  // the end means it never did (as far as the last answer goes).
  let waitedForStart = false;
  let notStarted = false;
  let graceGiven = false;
  // The late starter's boot time didn't fit before `hardDeadline`.
  let graceCutShort = false;

  /** At the deadline: may the wait go on? */
  const extend = async (t: number): Promise<boolean> => {
    if (!containerStarted) return false;
    if (t >= hardDeadline) {
      // One last look, so the error says whether it ever started. A read that
      // fails keeps what the provider said last.
      if (waitedForStart) {
        const last = await containerStarted().catch(() => null);
        if (last !== null) notStarted = last === false;
        // Started since the previous look, with no boot time left at all.
        if (last === true && !graceGiven) graceCutShort = true;
      }
      return false;
    }
    const answer = await containerStarted().catch(() => null);
    // Once the provider has said "not started", a failed read is not a reason
    // to give up: it was starting a moment ago.
    if (answer === false || (answer === null && waitedForStart && notStarted)) {
      waitedForStart = true;
      notStarted = true;
      deadline = Math.min(t + containerPollMs, hardDeadline);
      return true;
    }
    notStarted = false;
    if (answer === true && waitedForStart && !graceGiven) {
      graceGiven = true;
      graceCutShort = t + lateStartGraceMs > hardDeadline;
      deadline = Math.min(t + lateStartGraceMs, hardDeadline);
      return true;
    }
    return false;
  };

  while (now() < deadline || (await extend(now()))) {
    const askedAt = now();
    try {
      const res = await fetchImpl(healthUrl, {
        headers: {
          Authorization: `Bearer ${gatewaySecret}`,
          "X-Mastra-Auth": gatewaySecret,
        },
        cache: "no-store",
        signal: AbortSignal.timeout(10_000),
      });
      if (res.ok) {
        if (bootedAfter === undefined) return;
        const verdict = bootVerdict(await res.json().catch(() => null), askedAt, bootedAfter);
        if (verdict === "fresh") return;
        lastError =
          verdict === "previous"
            ? "the previous version was still running"
            : "it did not report when it started";
      } else {
        lastError = `HTTP ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`;
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
    await sleep(pollMs);
  }
  // Reaches the workspace dialog and the agent-computer settings surfaces
  // verbatim — name the agent computer, not the provider or the runtime.
  const waitedSeconds = Math.round((now() - started) / 1000);
  if (notStarted) {
    throw new RuntimeStillStartingError(
      `The agent computer had still not started after ${waitedSeconds}s`,
    );
  }
  if (graceCutShort) {
    throw new RuntimeStillStartingError(
      `The agent computer started late and was still starting after ${waitedSeconds}s`,
    );
  }
  throw new Error(
    `The agent computer did not come online within ${
      waitedForStart ? waitedSeconds : Math.round(timeoutMs / 1000)
    }s: ${lastError}`,
  );
}
