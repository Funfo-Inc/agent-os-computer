import assert from "node:assert/strict";
import { test } from "node:test";

import { agentsMemoryGb, macShareGb, restartWaiting, sameSize, type LocalSizeStatus } from "./size-status";

const STANDARD = { cpus: 4, memoryGb: 6 };
const base: LocalSizeStatus = {
  running: STANDARD,
  next: STANDARD,
  source: "standard",
  standard: STANDARD,
  options: [STANDARD, { cpus: 6, memoryGb: 8 }],
  mac: { cpus: 10, memoryGb: 18 },
  computerMemoryGb: 4,
  nextComputerMemoryGb: 4,
  keptForTheRestGb: 2,
};

test("a restart waits only when the next size differs and the flags do not fix it", () => {
  assert.equal(restartWaiting(base), false);
  assert.equal(restartWaiting({ ...base, next: { cpus: 6, memoryGb: 8 }, source: "chosen" }), true);
  assert.equal(restartWaiting({ ...base, next: { cpus: 6, memoryGb: 8 }, source: "flags" }), false);
});

test("the agents' share and the Mac's half match Sizing.swift", () => {
  assert.equal(agentsMemoryGb(base, STANDARD), 4);
  assert.equal(agentsMemoryGb(base, { cpus: 6, memoryGb: 12 }), 10);
  assert.equal(agentsMemoryGb({ ...base, keptForTheRestGb: 5 }, STANDARD), 2);
  assert.equal(macShareGb(base), 9);
  assert.equal(sameSize(STANDARD, { cpus: 4, memoryGb: 6 }), true);
  assert.equal(sameSize(STANDARD, { cpus: 6, memoryGb: 6 }), false);
});
