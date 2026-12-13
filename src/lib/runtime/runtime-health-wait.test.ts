import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  bootVerdict,
  containerStartedSince,
  isRuntimeStillStartingError,
  waitForRuntimeHealth,
} from "./runtime-health-wait";

const SWAP_AT = 1_000_000;

type Answer = { status: number; uptime?: number } | "down";

/**
 * A fake clock and a scripted `/health`: each probe answers the next entry
 * (the last one repeats) and each request takes `latencyMs`. Every sleep
 * advances the clock by the requested amount.
 */
function harness(answers: Answer[], latencyMs = 300) {
  let clock = SWAP_AT + 1_000;
  let probes = 0;
  const fetchImpl = (async () => {
    const answer = answers[Math.min(probes, answers.length - 1)];
    probes += 1;
    clock += latencyMs;
    if (answer === "down") throw new Error("fetch failed");
    const body = answer.uptime === undefined ? { ok: true } : { ok: true, uptime: answer.uptime };
    return new Response(JSON.stringify(body), { status: answer.status });
  }) as unknown as typeof fetch;
  return {
    opts: {
      fetchImpl,
      now: () => clock,
      sleep: async (ms: number) => {
        clock += ms;
      },
    },
    probes: () => probes,
  };
}

test("bootVerdict: a process that started after the swap is fresh, one from before is the previous version", () => {
  // Asked 5s after the swap; the new process has been up 3s → started 2s after the swap.
  assert.equal(bootVerdict({ uptime: 3 }, SWAP_AT + 5_000, SWAP_AT), "fresh");
  // The old container: up for days.
  assert.equal(bootVerdict({ uptime: 200_000 }, SWAP_AT + 5_000, SWAP_AT), "previous");
  // Started 1s BEFORE the swap (it had just woken): still the previous version.
  assert.equal(bootVerdict({ uptime: 6 }, SWAP_AT + 5_000, SWAP_AT), "previous");
});

test("bootVerdict: no usable uptime proves nothing", () => {
  for (const body of [null, "ok", {}, { uptime: "3" }, { uptime: -1 }, { uptime: Number.NaN }]) {
    assert.equal(bootVerdict(body, SWAP_AT + 5_000, SWAP_AT), "unknown", JSON.stringify(body));
  }
});

test("without bootedAfter the first healthy answer still wins (wake and provision paths)", async () => {
  const h = harness(["down", { status: 502 }, { status: 200, uptime: 200_000 }]);
  await waitForRuntimeHealth("https://rt/health", "secret", 60_000, h.opts);
  assert.equal(h.probes(), 3);
});

test("an image swap waits through the old container and the gap for the new one (one agent computer, 2026-11-02)", async () => {
  // The old container answered for ~a minute after the swap, then nothing
  // answered for ~100s, then the new container came up.
  const h = harness([
    { status: 200, uptime: 172_800 },
    { status: 200, uptime: 172_802 },
    { status: 200, uptime: 172_804 },
    "down",
    { status: 503 },
    { status: 503 },
    { status: 200, uptime: 4 },
  ]);
  await waitForRuntimeHealth("https://rt/health", "secret", 360_000, { ...h.opts, bootedAfter: SWAP_AT });
  assert.equal(h.probes(), 7, "returned before the new container answered");
});

test("a new image that never boots is a failure, even while the old container keeps answering", async () => {
  const h = harness([{ status: 200, uptime: 172_800 }]);
  await assert.rejects(
    waitForRuntimeHealth("https://rt/health", "secret", 30_000, { ...h.opts, bootedAfter: SWAP_AT }),
    /^Error: The agent computer did not come online within 30s: the previous version was still running$/,
  );
});

test("an answer that never says when it started is not taken as the new version", async () => {
  const h = harness([{ status: 200 }]);
  await assert.rejects(
    waitForRuntimeHealth("https://rt/health", "secret", 10_000, { ...h.opts, bootedAfter: SWAP_AT }),
    /did not report when it started/,
  );
});

test("the agent computer's /health keeps reporting uptime — the redeploy gate depends on it", () => {
  const source = readFileSync("apps/mastra-runtime/src/server.ts", "utf8");
  const health = source.slice(source.indexOf("function healthResponse("));
  assert.ok(
    /uptime:\s*process\.uptime\(\)/.test(health.slice(0, health.indexOf("\n}\n"))),
    "apps/mastra-runtime/src/server.ts healthResponse must keep `uptime: process.uptime()`",
  );
});

/**
 * A clock-driven `/health` and provider: the new container starts at
 * `startsAt` (null: never), answers from `answersAt` (null: never), and the
 * provider read throws while `readFails(clock)`.
 */
function slowStart(opts: { startsAt: number | null; answersAt: number | null; readFails?: (t: number) => boolean }) {
  let clock = SWAP_AT + 1_000;
  let asks = 0;
  const fetchImpl = (async () => {
    clock += 300;
    if (opts.answersAt !== null && clock >= opts.answersAt) {
      const uptime = (clock - opts.answersAt) / 1000 + 1;
      return new Response(JSON.stringify({ ok: true, uptime }), { status: 200 });
    }
    return new Response("no healthy upstream", { status: 503 });
  }) as unknown as typeof fetch;
  return {
    opts: {
      bootedAfter: SWAP_AT,
      fetchImpl,
      now: () => clock,
      sleep: async (ms: number) => {
        clock += ms;
      },
      containerStarted: async () => {
        asks += 1;
        if (opts.readFails?.(clock)) throw new Error("provider read failed");
        return opts.startsAt !== null && clock >= opts.startsAt;
      },
    },
    asks: () => asks,
    clock: () => clock,
  };
}

test("containerStartedSince: only the new container, once staged and started, counts as started", () => {
  const swap = SWAP_AT;
  assert.equal(containerStartedSince(undefined, swap), null, "provider unreadable");
  assert.equal(containerStartedSince(null, swap), false, "no container yet");
  // The old container (stopping) is still the newest: the new one isn't created.
  assert.equal(containerStartedSince({ status: "TASK_KILLING", createdAtMs: swap - 86_400_000 }, swap), false);
  assert.equal(containerStartedSince({ status: "TASK_STAGING", createdAtMs: swap + 1_000 }, swap), false);
  assert.equal(containerStartedSince({ status: "TASK_STARTING", createdAtMs: swap + 1_000 }, swap), false);
  assert.equal(containerStartedSince({ status: "TASK_RUNNING", createdAtMs: swap + 1_000 }, swap), true);
  // Second resolution on another clock: a second "before" the swap is the new one.
  assert.equal(containerStartedSince({ status: "TASK_RUNNING", createdAtMs: swap - 1_000 }, swap), true);
  assert.equal(containerStartedSince({ status: "TASK_FAILED", createdAtMs: swap + 1_000 }, swap), true);
});

test("a container the provider starts 8 minutes late is waited out and booted (one agent computer, 2026-11-18)", async () => {
  const h = slowStart({ startsAt: SWAP_AT + 490_000, answersAt: SWAP_AT + 525_000 });
  await waitForRuntimeHealth("https://rt/health", "secret", 360_000, { ...h.opts, maxWaitMs: 700_000 });
  assert.ok(h.clock() >= SWAP_AT + 525_000);
  // Asked at the deadline and every 20 s after it, not on every probe.
  assert.ok(h.asks() <= 9, `asked the provider ${h.asks()} times`);
});

test("still not started when the wait runs out: a still-starting error, not a failed boot", async () => {
  const h = slowStart({ startsAt: null, answersAt: null });
  await assert.rejects(
    waitForRuntimeHealth("https://rt/health", "secret", 360_000, { ...h.opts, maxWaitMs: 460_000 }),
    (err: unknown) =>
      isRuntimeStillStartingError(err) && /^The agent computer had still not started after 46\ds$/.test((err as Error).message),
  );
});

test("a container that started on time and never answers fails at the normal deadline", async () => {
  const h = slowStart({ startsAt: SWAP_AT, answersAt: null });
  await assert.rejects(
    waitForRuntimeHealth("https://rt/health", "secret", 360_000, { ...h.opts, maxWaitMs: 700_000 }),
    (err: unknown) =>
      !isRuntimeStillStartingError(err) &&
      /^The agent computer did not come online within 360s: HTTP 503: no healthy upstream$/.test((err as Error).message),
  );
  assert.equal(h.asks(), 1);
});

test("a late starter gets its boot time, and failing to come online in it is a real failure", async () => {
  const h = slowStart({ startsAt: SWAP_AT + 400_000, answersAt: null });
  await assert.rejects(
    waitForRuntimeHealth("https://rt/health", "secret", 360_000, { ...h.opts, maxWaitMs: 900_000 }),
    (err: unknown) =>
      !isRuntimeStillStartingError(err) && /did not come online within 58\ds/.test((err as Error).message),
  );
});

test("a late starter whose boot time doesn't fit is still starting, not failed", async () => {
  for (const startsAt of [SWAP_AT + 420_000, SWAP_AT + 450_000]) {
    const h = slowStart({ startsAt, answersAt: null });
    await assert.rejects(
      waitForRuntimeHealth("https://rt/health", "secret", 360_000, { ...h.opts, maxWaitMs: 460_000 }),
      (err: unknown) =>
        isRuntimeStillStartingError(err) && /started late and was still starting/.test((err as Error).message),
    );
  }
});

test("a failed provider read after 'not started' keeps the wait going", async () => {
  const h = slowStart({
    startsAt: SWAP_AT + 490_000,
    answersAt: SWAP_AT + 525_000,
    readFails: (t) => t >= SWAP_AT + 380_000 && t < SWAP_AT + 450_000,
  });
  await waitForRuntimeHealth("https://rt/health", "secret", 360_000, { ...h.opts, maxWaitMs: 700_000 });
});

test("an unreadable provider at the deadline changes nothing: the wait gives up as before", async () => {
  const h = slowStart({ startsAt: null, answersAt: null, readFails: () => true });
  await assert.rejects(
    waitForRuntimeHealth("https://rt/health", "secret", 360_000, { ...h.opts, maxWaitMs: 700_000 }),
    (err: unknown) => !isRuntimeStillStartingError(err) && /within 360s/.test((err as Error).message),
  );
});
