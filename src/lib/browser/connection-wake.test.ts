import assert from "node:assert/strict";
import { test } from "node:test";

import {
  createWakeDetector,
  sleepUntilWake,
  WAKE_SLEEP_GAP_MS,
  WAKE_TICK_MS,
  type ConnectionWake,
} from "./connection-wake";

function detector() {
  let now = 1_000_000;
  const wakes: ConnectionWake[] = [];
  const wake = createWakeDetector({ now: () => now, emit: (event) => wakes.push(event) });
  return {
    wake,
    wakes,
    advance(ms: number) {
      now += ms;
    },
  };
}

test("a tick far past its due time on a visible page reads as sleep", () => {
  const { wake, wakes, advance } = detector();
  advance(WAKE_TICK_MS);
  wake.tick(true);
  assert.equal(wakes.length, 0, "an on-time tick is not a wake");
  advance(10 * 60_000);
  wake.tick(true);
  assert.equal(wakes.length, 1);
  assert.equal(wakes[0].reason, "sleep");
  assert.equal(wakes[0].awayMs, 10 * 60_000 - WAKE_TICK_MS);
});

test("a slightly late tick (a busy main thread) is not sleep", () => {
  const { wake, wakes, advance } = detector();
  advance(WAKE_TICK_MS + WAKE_SLEEP_GAP_MS);
  wake.tick(true);
  assert.deepEqual(wakes, []);
});

test("a hidden tab's throttled ticks are not sleep; coming back reports visible", () => {
  const { wake, wakes, advance } = detector();
  wake.visibility(false);
  advance(60_000);
  wake.tick(false);
  advance(60_000);
  wake.tick(true);
  assert.deepEqual(wakes, [], "throttled ticks while hidden say nothing");
  wake.visibility(true);
  assert.deepEqual(wakes, [{ reason: "visible", awayMs: 120_000 }]);
  // The next on-time tick after coming back is not mistaken for sleep.
  advance(WAKE_TICK_MS);
  wake.tick(true);
  assert.equal(wakes.length, 1);
});

test("network back and a back/forward-cache restore are wakes; a fresh load is not", () => {
  const { wake, wakes } = detector();
  wake.online();
  wake.pageshow(false);
  wake.pageshow(true);
  assert.deepEqual(
    wakes.map((event) => event.reason),
    ["online", "pageshow"],
  );
});

test("sleepUntilWake ends on its timer, or at once when aborted", async () => {
  const started = Date.now();
  await sleepUntilWake(20);
  assert.ok(Date.now() - started >= 15);

  const ctrl = new AbortController();
  const waiting = sleepUntilWake(Infinity, ctrl.signal);
  ctrl.abort();
  await waiting;

  const aborted = new AbortController();
  aborted.abort();
  await sleepUntilWake(Infinity, aborted.signal);
});
