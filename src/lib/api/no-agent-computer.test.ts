import assert from "node:assert/strict";
import { test } from "node:test";

import { NO_AGENT_COMPUTER_ERROR, isNoAgentComputerError } from "./no-agent-computer";

test("matches the body currentTenant() returns", () => {
  assert.equal(isNoAgentComputerError(NO_AGENT_COMPUTER_ERROR), true);
  assert.equal(isNoAgentComputerError(` ${NO_AGENT_COMPUTER_ERROR.toUpperCase()} `), true);
});

test("still matches the legacy no-workspace phrasing", () => {
  assert.equal(isNoAgentComputerError("no workspace"), true);
  assert.equal(
    isNoAgentComputerError(
      "no workspace — create one in Settings → Runtime before using this surface",
    ),
    true,
  );
});

test("does not swallow unrelated failures", () => {
  assert.equal(isNoAgentComputerError(null), false);
  assert.equal(isNoAgentComputerError(""), false);
  assert.equal(isNoAgentComputerError("unauthenticated"), false);
  assert.equal(isNoAgentComputerError("agent computer is not provisioned"), false);
  assert.equal(isNoAgentComputerError("no agent computer owner to transfer to"), false);
});
