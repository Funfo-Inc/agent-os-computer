import assert from "node:assert/strict";
import { test } from "node:test";

import {
  createPresencePublisher,
  heartbeatOutcomeFromResponse,
  type HeartbeatOutcome,
} from "./publisher";
import { presenceBackoffMs, retryAfterMs } from "./timing";

/** A deterministic clock: timers only fire when the test advances time. */
function fakeClock() {
  let now = 0;
  let nextId = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    setTimer: (fn: () => void, ms: number) => {
      const id = nextId++;
      timers.set(id, { at: now + ms, fn });
      return id;
    },
    clearTimer: (id: unknown) => {
      timers.delete(id as number);
    },
    /** Advance to `now + ms`, firing due timers in order and letting awaits settle. */
    advance: async (ms: number) => {
      const target = now + ms;
      for (;;) {
        await flush();
        const due = [...timers.entries()]
          .filter(([, t]) => t.at <= target)
          .sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        now = due[1].at;
        due[1].fn();
      }
      now = target;
      await flush();
    },
    pending: () => [...timers.values()].map((t) => t.at - now).sort((a, b) => a - b),
  };
}

async function flush() {
  for (let i = 0; i < 5; i++) await Promise.resolve();
}

function harness(
  outcomes: Array<HeartbeatOutcome | Error> = [],
  { hold = false }: { hold?: boolean } = {},
) {
  const clock = fakeClock();
  let visible = true;
  const sends: AbortSignal[] = [];
  let accepted = 0;
  let pendingResolve: ((o: HeartbeatOutcome) => void) | null = null;
  // Held responses stay pending until the test resolves them.
  const manual = hold;
  const publisher = createPresencePublisher({
    isVisible: () => visible,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    onAccepted: () => {
      accepted += 1;
    },
    send: (signal) => {
      sends.push(signal);
      if (manual) {
        return new Promise((resolve) => {
          pendingResolve = resolve;
        });
      }
      const next = outcomes.shift() ?? { kind: "ok" };
      return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
    },
  });
  return {
    publisher,
    clock,
    sends,
    get accepted() {
      return accepted;
    },
    setVisible: (v: boolean) => {
      visible = v;
    },
    resolvePending: (o: HeartbeatOutcome) => {
      const r = pendingResolve;
      pendingResolve = null;
      r?.(o);
    },
  };
}

test("beats immediately on entry, then every 30 s while visible", async () => {
  const h = harness();
  await h.clock.advance(0);
  assert.equal(h.sends.length, 1);
  assert.equal(h.accepted, 1);

  await h.clock.advance(29_999);
  assert.equal(h.sends.length, 1);
  await h.clock.advance(1);
  assert.equal(h.sends.length, 2);
  await h.clock.advance(60_000);
  assert.equal(h.sends.length, 4);
  h.publisher.dispose();
});

test("a hidden page publishes nothing; becoming visible beats right away", async () => {
  const h = harness();
  await h.clock.advance(0);
  h.setVisible(false);
  h.publisher.pause();
  await h.clock.advance(5 * 60_000);
  assert.equal(h.sends.length, 1, "no beats while hidden");
  assert.deepEqual(h.clock.pending(), [], "nothing scheduled while hidden");

  h.setVisible(true);
  h.publisher.wake();
  await h.clock.advance(0);
  assert.equal(h.sends.length, 2);
  h.publisher.dispose();
});

test("an interval tick that fires while hidden does not send", async () => {
  const h = harness();
  await h.clock.advance(0);
  // Hidden without the pause() event (e.g. the event was missed): the timer
  // still fires, but the visibility check refuses to publish.
  h.setVisible(false);
  await h.clock.advance(30_000);
  assert.equal(h.sends.length, 1);
  h.publisher.dispose();
});

test("never two beats in flight; wakes during a request coalesce into it", async () => {
  const h = harness([], { hold: true });
  h.publisher.wake();
  h.publisher.wake();
  await h.clock.advance(0);
  // The entry beat is still pending — neither wake started a second request.
  assert.equal(h.sends.length, 1);
  h.resolvePending({ kind: "ok" });
  await h.clock.advance(0);
  assert.equal(h.accepted, 1);
  h.publisher.dispose();
});

test("a request that hangs is aborted after 10 s and retried with backoff", async () => {
  const h = harness([], { hold: true });
  await h.clock.advance(0);
  const first = h.sends[0]!;
  assert.equal(first.aborted, false);
  await h.clock.advance(10_000);
  assert.equal(first.aborted, true, "timed out");
  // A real fetch rejects once aborted.
  h.resolvePending({ kind: "retry" });
  await h.clock.advance(0);
  assert.deepEqual(h.clock.pending(), [5_000], "first retry after 5 s");
  h.publisher.dispose();
});

test("transient failures back off 5 s, 10 s, 20 s … capped at 60 s, then reset", async () => {
  const h = harness([
    { kind: "retry" },
    new Error("network down"),
    { kind: "retry" },
    { kind: "retry" },
    { kind: "retry" },
    { kind: "retry" },
    { kind: "ok" },
  ]);
  await h.clock.advance(0);
  const gaps: number[] = [];
  for (let i = 0; i < 6; i++) {
    gaps.push(h.clock.pending()[0]!);
    await h.clock.advance(h.clock.pending()[0]!);
  }
  assert.deepEqual(gaps, [5_000, 10_000, 20_000, 40_000, 60_000, 60_000]);
  assert.equal(h.accepted, 1);
  assert.deepEqual(h.clock.pending(), [30_000], "back to the normal cadence");
  h.publisher.dispose();
});

test("Retry-After stretches the backoff but never past the cap", () => {
  assert.equal(presenceBackoffMs(1, 12_000), 12_000);
  assert.equal(presenceBackoffMs(1, 600_000), 60_000);
  assert.equal(retryAfterMs("7"), 7_000);
  assert.equal(retryAfterMs("Wed, 21 Oct 2015 07:28:00 GMT"), 0);
  assert.equal(retryAfterMs(null), 0);
});

test("terminal answers stop the loop for this scope; wakes can't restart it", async () => {
  for (const kind of ["disabled", "forbidden"] as const) {
    const h = harness([{ kind }]);
    await h.clock.advance(0);
    assert.deepEqual(h.clock.pending(), []);
    h.publisher.wake();
    await h.clock.advance(5 * 60_000);
    assert.equal(h.sends.length, 1, `${kind}: no further beats`);
    assert.equal(h.accepted, 0);
  }
});

test("dispose cancels the in-flight request and ignores its late answer", async () => {
  const h = harness([], { hold: true });
  await h.clock.advance(0);
  h.publisher.dispose();
  assert.equal(h.sends[0]!.aborted, true);
  h.resolvePending({ kind: "ok" });
  await h.clock.advance(60_000);
  assert.equal(h.accepted, 0, "a late answer from an old scope is ignored");
  assert.deepEqual(h.clock.pending(), []);
  assert.equal(h.sends.length, 1);
});

test("responses classify into loop outcomes", async () => {
  const res = (status: number, body?: unknown, headers: Record<string, string> = {}) => ({
    status,
    ok: status >= 200 && status < 300,
    headers: new Headers(headers),
    json: async () => body,
  });
  assert.deepEqual(await heartbeatOutcomeFromResponse(res(204), retryAfterMs), { kind: "ok" });
  assert.deepEqual(
    await heartbeatOutcomeFromResponse(res(200, { enabled: false }), retryAfterMs),
    { kind: "disabled" },
  );
  for (const status of [400, 401, 403, 404]) {
    assert.deepEqual(await heartbeatOutcomeFromResponse(res(status), retryAfterMs), {
      kind: "forbidden",
    });
  }
  assert.deepEqual(
    await heartbeatOutcomeFromResponse(res(429, null, { "Retry-After": "30" }), retryAfterMs),
    { kind: "retry", retryAfterMs: 30_000 },
  );
  assert.deepEqual(await heartbeatOutcomeFromResponse(res(503), retryAfterMs), {
    kind: "retry",
    retryAfterMs: 0,
  });
});
