import assert from "node:assert/strict";
import { test } from "node:test";

import {
  isNoRunningInstanceMessage,
  isRuntimeBootingMessage,
  sanitizeRuntimeError,
} from "./unavailable";

// The exact strings the UI was showing users during the 2026-07-26 image
// rollout — the regression this module exists to prevent.
test("recognizes the errors a redeploying runtime actually produces", () => {
  const booting = [
    'Couldn\'t load this thread\'s messages: {"error":"runtime returned 503","body":"no healthy upstream"}',
    "Tenant d8979dfa-3ca6-4ce3-9f92-3f9529567b8c GET /admin/editor/agents failed: 503",
    "runtime returned 502",
    "connect ECONNREFUSED 10.0.0.4:8080",
    "socket hang up",
    "fetch failed",
  ];
  for (const message of booting) {
    assert.ok(isRuntimeBootingMessage(message), `should be treated as booting: ${message}`);
  }
});

// Anything outside the boot window must still reach the user — hiding a real
// failure behind "starting…" would be the same dishonesty in the other
// direction.
test("leaves real failures alone", () => {
  const real = [
    "Tenant d8979dfa-3ca6-4ce3-9f92-3f9529567b8c GET /admin/editor/agents failed: 401",
    "agent not found",
    "runtime returned 400: unknown tool id `gemini_ocr`",
    "Could not inspect runtime agents: invalid gateway secret",
    "",
    null,
    undefined,
  ];
  for (const message of real) {
    assert.ok(!isRuntimeBootingMessage(message), `should NOT be treated as booting: ${message}`);
  }
});

// A 503 inside an unrelated payload (a tool calling someone else's API) would
// be a false positive, but the digit run must not match a bare id either.
test("does not match status-like digits inside longer numbers", () => {
  assert.ok(!isRuntimeBootingMessage("request 15034 failed"));
  assert.ok(!isRuntimeBootingMessage("model gpt-5.4-mini returned nothing"));
});

// Verbatim from the 2026-08-07 Sentry issue FUNFO-CONTROL-PLANE-2: a workspace
// tree read fell back to exec while the tenant's service was scaling to zero,
// and the provider's wording is the only signal that "retry after a cold start"
// is the right response rather than surfacing a 500.
test("recognizes the provider's no-live-container wording", () => {
  const message =
    "Command execution failed: Command initialization failed: " +
    "No running instance found for service 6a6a09b25bb6c16abca5906b";
  assert.ok(isNoRunningInstanceMessage(message));
  // It is a not-serving-yet state, so the UI should read it as "starting" too.
  assert.ok(isRuntimeBootingMessage(message));
});

// The exec path cold-starts and retries on this and only this — widening it to
// every gateway 5xx would turn one wasted retry into a wake-up storm.
test("stays narrower than the general booting check", () => {
  for (const message of ["no healthy upstream", "runtime returned 503", "fetch failed", "", null]) {
    assert.ok(
      !isNoRunningInstanceMessage(message),
      `should NOT trigger an exec cold-start retry: ${message}`,
    );
  }
});

test("strips the internal tenant id but keeps the reportable part", () => {
  assert.equal(
    sanitizeRuntimeError(
      "Tenant d8979dfa-3ca6-4ce3-9f92-3f9529567b8c GET /admin/editor/agents failed: 401",
    ),
    "GET /admin/editor/agents failed: 401",
  );
  assert.equal(sanitizeRuntimeError("agent not found"), "agent not found");
  assert.equal(sanitizeRuntimeError(null), "");
});
