import assert from "node:assert/strict";
import { test } from "node:test";

import { attemptTimeoutMsFor } from "./llm-attempt-timeout.js";

test("the first attempt stays short; each retry doubles the wait up to the cap", () => {
  const waits = Array.from({ length: 8 }, (_, i) => attemptTimeoutMsFor(i + 1, 4_000, 30_000));
  assert.deepEqual(waits, [4_000, 8_000, 16_000, 30_000, 30_000, 30_000, 30_000, 30_000]);
});

test("a request that needs 6 s for headers now succeeds on the second attempt", () => {
  // Before: a fixed 4 s budget timed it out on all eight attempts.
  const needs = 6_000;
  const firstFit = Array.from({ length: 8 }, (_, i) => i + 1).find((n) => attemptTimeoutMsFor(n, 4_000, 30_000) > needs);
  assert.equal(firstFit, 2);
});

test("a cap below the base never shortens the first attempt", () => {
  assert.equal(attemptTimeoutMsFor(1, 4_000, 1_000), 4_000);
  assert.equal(attemptTimeoutMsFor(5, 4_000, 1_000), 4_000);
  assert.equal(attemptTimeoutMsFor(0, 4_000, 30_000), 4_000);
});
