import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import {
  ADD_ONS, BILLING_COMPUTERS, BILLING_PLAN_IDS, BILLING_PLANS,
  alwaysOnMonthlyUsd, computeUpgradeMonthlyUsd,
} from "./catalog";
import { DRIVE_STORAGE_OPTIONS_GB, RUNTIME_PLANS, RUNTIME_STORAGE_OPTIONS_GB } from "../runtime/plans";

test("hosted plan prices and allowances match the agreed PR #1079 proposal", () => {
  assert.deepEqual(BILLING_PLAN_IDS.map((id) => {
    const p = BILLING_PLANS[id];
    return [id, p.monthlyUsd, p.includedSeats, p.includedLocalGb, p.includedCloudGb, p.maxAwakeHoursPerDay, p.alwaysOnIncluded];
  }), [
    ["starter", 50, 3, 10, 50, 12, false],
    ["team", 150, 5, 20, 200, 14, false],
    ["scale", 300, 10, 50, 500, null, true],
  ]);
  assert.deepEqual(BILLING_PLAN_IDS.map(alwaysOnMonthlyUsd), [100, 200, 300]);
  assert.deepEqual(ADD_ONS.alwaysOn.plans, ["starter", "team"]);
  assert.deepEqual([
    ADD_ONS.seat.monthlyUsd,
    [ADD_ONS.localBlock.gb, ADD_ONS.localBlock.monthlyUsd],
    [ADD_ONS.cloudBlock.gb, ADD_ONS.cloudBlock.monthlyUsd],
    ADD_ONS.alwaysOn.monthlyUsd,
  ], [5, [10, 6], [50, 3], 50]);
});

test("all customer computers and included storage are offered by the runtime", () => {
  for (const advertised of BILLING_COMPUTERS) {
    const runtime = RUNTIME_PLANS.find((computer) => computer.id === advertised.id);
    assert.ok(runtime, `${advertised.id}: advertised computer must be provisionable`);
    assert.equal(advertised.vcpu, runtime.vcpu);
    assert.equal(advertised.memoryGb, runtime.memoryGb);
  }
  for (const plan of Object.values(BILLING_PLANS)) {
    assert.ok(RUNTIME_STORAGE_OPTIONS_GB.includes(plan.includedLocalGb));
    assert.ok(DRIVE_STORAGE_OPTIONS_GB.includes(plan.includedCloudGb));
  }
});

test("upgrade quotes match the agreed matrix and prohibit below-plan sizes", () => {
  assert.deepEqual(BILLING_PLAN_IDS.map((id) => BILLING_COMPUTERS.map((computer) => computeUpgradeMonthlyUsd(id, computer.id))), [
    [0, 50, 100, 200],
    [null, 0, 50, 150],
    [null, null, 0, 100],
  ]);
  assert.deepEqual(BILLING_COMPUTERS.at(-1), { id: "nf-compute-400-16", vcpu: 4, memoryGb: 16 });
});

test("landing price surfaces use the shared catalog instead of literal amounts", () => {
  for (const file of ["pricing.tsx", "hero.tsx"]) {
    const source = readFileSync(join(__dirname, "../../components/landing", file), "utf8");
    assert.match(source, /@\/lib\/billing\/catalog/);
    assert.doesNotMatch(source, /\$\d+/);
  }
});
