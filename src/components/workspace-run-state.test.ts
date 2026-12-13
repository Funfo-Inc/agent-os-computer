import assert from "node:assert/strict";
import { test } from "node:test";

import { switcherOrder, workspaceRunState } from "@/components/workspace-run-state";

test("running agent computers come first, newest first within each part", () => {
  type Row = Parameters<typeof workspaceRunState>[0] & { slug: string };
  const oldestFirst: Row[] = [
    { slug: "asleep-oldest", status: "active", sleeping: true },
    { slug: "running-older", status: "active", sleeping: false },
    { slug: "failed", status: "failed", sleeping: false },
    { slug: "asleep-newer", status: "active", sleeping: true },
    { slug: "starting", status: "provisioning", sleeping: false },
    { slug: "running-newer", status: "active", sleeping: false },
  ];
  assert.deepEqual(
    switcherOrder(oldestFirst, workspaceRunState).map((row) => row.slug),
    ["running-newer", "running-older", "starting", "asleep-newer", "failed", "asleep-oldest"],
  );
  // The API's list is left as it was: other callers rely on its order.
  assert.equal(oldestFirst[0]?.slug, "asleep-oldest");
});

test("the order follows the same run state the row shows, live probe included", () => {
  const order = (currentFlagAsleep: boolean, liveAsleep: boolean) =>
    switcherOrder(
      [
        { slug: "other", status: "active" as const, sleeping: false },
        { slug: "current", status: "active" as const, sleeping: currentFlagAsleep },
      ],
      (row) =>
        workspaceRunState({
          ...row,
          live:
            row.slug === "current"
              ? { sleeping: liveAsleep, starting: false, known: true }
              : null,
        }),
    ).map((row) => row.slug);

  // The flag says asleep, the probe has seen it awake: it stays in the running part.
  assert.deepEqual(order(true, false), ["current", "other"]);
  // The flag says awake, the probe has seen it at zero instances: it drops below.
  assert.deepEqual(order(false, true), ["other", "current"]);
});

test("an active agent computer reads the DB sleeping flag when no live state is known", () => {
  assert.equal(
    workspaceRunState({ status: "active", sleeping: false }).labelKey,
    "Running",
  );
  assert.equal(
    workspaceRunState({ status: "active", sleeping: true }).labelKey,
    "Asleep",
  );
});

test("the live probe wins over the DB flag once it has observed the runtime", () => {
  // Flag says asleep, but the provider reports instances > 0 (an out-of-band
  // wake the sweep hasn't reconciled yet) — the row must say Running.
  assert.equal(
    workspaceRunState({
      status: "active",
      sleeping: true,
      live: { sleeping: false, starting: false, known: true },
    }).labelKey,
    "Running",
  );
  // And the reverse: flag stale at "awake", provider at zero instances.
  assert.equal(
    workspaceRunState({
      status: "active",
      sleeping: false,
      live: { sleeping: true, starting: false, known: true },
    }).labelKey,
    "Asleep",
  );
});

test("an unknown live read (first tick pending / always-on control plane) does not override the flag", () => {
  assert.equal(
    workspaceRunState({
      status: "active",
      sleeping: true,
      live: { sleeping: false, starting: false, known: false },
    }).labelKey,
    "Asleep",
  );
});

test("a live mid-boot status shows Starting regardless of the flag", () => {
  assert.equal(
    workspaceRunState({
      status: "active",
      sleeping: true,
      live: { sleeping: false, starting: true, known: true },
    }).labelKey,
    "Starting",
  );
});

test("provisioning, failed and absent runtimes map to their own states", () => {
  assert.equal(
    workspaceRunState({ status: "provisioning", sleeping: false }).labelKey,
    "Starting",
  );
  assert.equal(
    workspaceRunState({ status: "failed", sleeping: false }).labelKey,
    "Attention needed",
  );
  assert.equal(
    workspaceRunState({ status: "absent", sleeping: false }).labelKey,
    "No agent computer",
  );
  // A failed runtime stays "Attention needed" even if a live read says awake.
  assert.equal(
    workspaceRunState({
      status: "failed",
      sleeping: false,
      live: { sleeping: false, starting: false, known: true },
    }).labelKey,
    "Attention needed",
  );
});
