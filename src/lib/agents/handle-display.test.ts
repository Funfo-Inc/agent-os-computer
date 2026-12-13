import assert from "node:assert/strict";
import { test } from "node:test";

import { displayAgentHandle } from "./handle-display";

test("the cloud shows a handle as stored", () => {
  assert.equal(displayAgentHandle("@agent-manager-0d15bdf4", false), "@agent-manager-0d15bdf4");
});

test("a local edition drops the member hash from a seeded agent's handle", () => {
  assert.equal(displayAgentHandle("@agent-manager-0d15bdf4", true), "@agent-manager");
  assert.equal(displayAgentHandle("browser-0d15bdf4", true), "browser");
});

test("a local edition leaves other handles alone", () => {
  assert.equal(displayAgentHandle("@administrator", true), "@administrator");
  assert.equal(displayAgentHandle("@sales-report", true), "@sales-report");
  // Eight letters that are not all hex digits are part of the name.
  assert.equal(displayAgentHandle("@weekly-forecast", true), "@weekly-forecast");
  // A hash in the middle is not the member hash.
  assert.equal(displayAgentHandle("@browser-0d15bdf4-copy", true), "@browser-0d15bdf4-copy");
});
