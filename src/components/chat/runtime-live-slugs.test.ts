import assert from "node:assert/strict";
import { test } from "node:test";

import type { RuntimeAgentsResponse } from "@/components/shell/types";
import { carryLiveSlugs, LIVE_SLUGS_GRACE_MS } from "./runtime-live-slugs";

function response(runtime: Partial<RuntimeAgentsResponse["runtime"]>): RuntimeAgentsResponse {
  return {
    agents: [],
    runtime: {
      ok: true,
      error: null,
      asleep: false,
      slugs: [],
      mountedSlugs: [],
      mismatches: { onlyInSupabase: [], onlyInRuntime: [] },
      ...runtime,
    },
  };
}

const T0 = 1_000_000;
const good = carryLiveSlugs(response({ slugs: ["administrator", "lark-leo"] }), undefined, T0);
// What /api/agents sends when the agent computer missed the 10 s budget.
const timedOut = response({ ok: false, error: "The operation was aborted due to timeout", slugs: [] });

test("a good read is stamped with when it was taken", () => {
  assert.equal(good.runtime.liveAt, T0);
  assert.deepEqual(good.runtime.slugs, ["administrator", "lark-leo"]);
  assert.equal(good.runtime.slugsCarried, undefined);
});

test("a read that failed while awake keeps the last known loaded agents", () => {
  const next = carryLiveSlugs(timedOut, good, T0 + 30_000);
  assert.deepEqual(next.runtime.slugs, ["administrator", "lark-leo"]);
  assert.equal(next.runtime.slugsCarried, true);
  assert.equal(next.runtime.ok, false, "the failure itself is still reported");
  assert.equal(next.runtime.liveAt, T0, "the clock runs from the last GOOD read");
});

test("several failed reads in a row carry the same answer, until the grace window ends", () => {
  const second = carryLiveSlugs(timedOut, carryLiveSlugs(timedOut, good, T0 + 30_000), T0 + 90_000);
  assert.deepEqual(second.runtime.slugs, ["administrator", "lark-leo"]);
  const expired = carryLiveSlugs(timedOut, second, T0 + LIVE_SLUGS_GRACE_MS + 1);
  assert.deepEqual(expired.runtime.slugs, [], "a computer that stays unreachable shows it");
  assert.equal(expired.runtime.slugsCarried, undefined);
});

test("an asleep answer and a first-ever failure are never overridden", () => {
  const asleep = carryLiveSlugs(response({ ok: false, asleep: true, slugs: [] }), good, T0 + 10_000);
  assert.deepEqual(asleep.runtime.slugs, []);
  assert.equal(asleep.runtime.slugsCarried, undefined);
  const cold = carryLiveSlugs(timedOut, undefined, T0);
  assert.deepEqual(cold.runtime.slugs, []);
});

test("the next good read replaces a carried answer", () => {
  const carried = carryLiveSlugs(timedOut, good, T0 + 30_000);
  const back = carryLiveSlugs(response({ slugs: ["administrator"] }), carried, T0 + 40_000);
  assert.deepEqual(back.runtime.slugs, ["administrator"]);
  assert.equal(back.runtime.slugsCarried, undefined);
  assert.equal(back.runtime.liveAt, T0 + 40_000);
});
