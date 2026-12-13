import assert from "node:assert/strict";
import test from "node:test";

import { parseClaudeAuthStatus, parseCliVersion } from "./claude-auth-status";

test("a Claude plan sign-in is a plan, with its address and plan name", () => {
  const status = parseClaudeAuthStatus(
    JSON.stringify({
      loggedIn: true,
      authMethod: "claude.ai",
      apiProvider: "firstParty",
      email: "person@example.com",
      subscriptionType: "max",
      planTier: "max_20x",
    }),
  );
  assert.deepEqual(status, { signedIn: true, plan: true, email: "person@example.com", planType: "max" });
});

test("a sign-in that is not a Claude plan is not a plan", () => {
  const status = parseClaudeAuthStatus(JSON.stringify({ loggedIn: true, authMethod: "api_key" }));
  assert.deepEqual(status, { signedIn: true, plan: false, email: null, planType: null });
});

test("signed out", () => {
  assert.deepEqual(parseClaudeAuthStatus(JSON.stringify({ loggedIn: false })), { signedIn: false });
});

test("output that is not the status answer gives nothing", () => {
  assert.equal(parseClaudeAuthStatus("Not logged in"), null);
  assert.equal(parseClaudeAuthStatus(JSON.stringify({ email: "person@example.com" })), null);
  assert.equal(parseClaudeAuthStatus("null"), null);
});

test("the version is the number alone", () => {
  assert.equal(parseCliVersion("2.1.325 (Claude Code)\n"), "2.1.325");
  assert.equal(parseCliVersion("codex-cli 0.130.0-alpha.2"), "0.130.0-alpha.2");
  assert.equal(parseCliVersion("no version here"), null);
});
