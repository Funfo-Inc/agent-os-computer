import assert from "node:assert/strict";
import { test } from "node:test";

import {
  composeSigninSavedMessage,
  parseSigninSavedMessage,
} from "@/lib/connections/browser-signin-message";

/**
 * One string, two readers: the agent takes the composed turn at face value
 * (label + "continue with browser_fill_secret"), the web bubble parses it back
 * into a chip. If compose and parse drift, saved sign-ins silently render as
 * raw bracket text again — exactly the polish this pair exists to provide.
 */

test("compose → parse round-trips with and without a username", () => {
  const withUser = composeSigninSavedMessage({
    label: "WANTEDLY",
    username: "hana.sato@example.com",
  });
  assert.equal(
    withUser,
    "[Saved sign-in: WANTEDLY — username hana.sato@example.com. Continue with browser_fill_secret.]",
  );
  assert.deepEqual(parseSigninSavedMessage(withUser), {
    label: "WANTEDLY",
    username: "hana.sato@example.com",
  });

  const bare = composeSigninSavedMessage({ label: "ACME_PORTAL", username: null });
  assert.equal(bare, "[Saved sign-in: ACME_PORTAL. Continue with browser_fill_secret.]");
  assert.deepEqual(parseSigninSavedMessage(bare), { label: "ACME_PORTAL", username: null });
});

test("ordinary messages are not mistaken for a saved-sign-in turn", () => {
  assert.equal(parseSigninSavedMessage("i should have saved"), null);
  assert.equal(parseSigninSavedMessage("[Saved sign-in: ]"), null);
  // A user merely TALKING about the flow, without the exact composed shape.
  assert.equal(parseSigninSavedMessage("[Saved sign-in: X] something else"), null);
});

test("a username containing an email address survives the round trip", () => {
  // Usernames routinely carry dots and @ — only the LAST fixed separator may
  // split, and there is exactly one.
  const composed = composeSigninSavedMessage({ label: "A B", username: "x — y@z.dev" });
  const parsed = parseSigninSavedMessage(composed);
  assert.equal(parsed?.label, "A B");
});
