import assert from "node:assert/strict";
import { test } from "node:test";

import {
  composeConnectionConnectedMessage,
  parseConnectionConnectedMessage,
} from "@/lib/connections/connection-connected-message";
import { CONNECTION_LANES } from "@/lib/connections/lanes";

/**
 * One string, two readers: the agent takes the composed turn at face value
 * (brand + lane id + "continue"), the web bubble parses it back into a chip.
 * If compose and parse drift, connected confirmations silently render as raw
 * bracket text again — exactly the polish this pair exists to provide.
 */

test("compose → parse round-trips with and without an account", () => {
  const withAccount = composeConnectionConnectedMessage({
    lane: "gws",
    brand: "Google",
    account: "hana.sato@example.com",
  });
  assert.equal(
    withAccount,
    "[Connected: Google (gws) — hana.sato@example.com. The account connection is ready — continue.]",
  );
  assert.deepEqual(parseConnectionConnectedMessage(withAccount), {
    lane: "gws",
    brand: "Google",
    account: "hana.sato@example.com",
  });

  const bare = composeConnectionConnectedMessage({
    lane: "funfo-pos",
    brand: "funfo POS",
    account: null,
  });
  assert.equal(
    bare,
    "[Connected: funfo POS (funfo-pos). The account connection is ready — continue.]",
  );
  assert.deepEqual(parseConnectionConnectedMessage(bare), {
    lane: "funfo-pos",
    brand: "funfo POS",
    account: null,
  });
});

test("ordinary messages are not mistaken for a connected turn", () => {
  assert.equal(parseConnectionConnectedMessage("connected at last"), null);
  assert.equal(parseConnectionConnectedMessage("[Connected: ]"), null);
  // A user merely TALKING about the flow, without the exact composed shape.
  assert.equal(
    parseConnectionConnectedMessage("[Connected: Google (gws)] something else"),
    null,
  );
  // Missing the (lane) suffix — not a composed turn.
  assert.equal(
    parseConnectionConnectedMessage(
      "[Connected: Google. The account connection is ready — continue.]",
    ),
    null,
  );
});

test("every registry lane's brand and id survive the round trip", () => {
  // The card composes from the live registry — brands with spaces ("funfo
  // POS", "Claude Code", "Website sign-ins") and ids with dashes must all
  // parse back exactly.
  for (const lane of CONNECTION_LANES) {
    const composed = composeConnectionConnectedMessage({
      lane: lane.id,
      brand: lane.brand,
      account: "someone@example.com",
    });
    assert.deepEqual(parseConnectionConnectedMessage(composed), {
      lane: lane.id,
      brand: lane.brand,
      account: "someone@example.com",
    });
  }
});

test("an account containing the separator still yields the right brand and lane", () => {
  // Accounts are emails/org ids in practice, but the parse must not explode
  // on a decorative one — only the FIRST separator splits.
  const composed = composeConnectionConnectedMessage({
    lane: "github",
    brand: "GitHub",
    account: "org — team",
  });
  const parsed = parseConnectionConnectedMessage(composed);
  assert.equal(parsed?.brand, "GitHub");
  assert.equal(parsed?.lane, "github");
});
