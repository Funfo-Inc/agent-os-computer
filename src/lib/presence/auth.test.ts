import assert from "node:assert/strict";
import { test } from "node:test";
import { createClient } from "@supabase/supabase-js";

import { resolvePresenceUser } from "./auth";
import { heartbeatOutcomeFromResponse } from "./publisher";
import { retryAfterMs } from "./timing";

const user = { id: "member-a", email: "a@example.test", user_metadata: {} };

test("a Supabase auth outage stays retryable, then recovers without a new session", async () => {
  let unavailable = true;
  const client = createClient("https://presence.test", "test-only-key", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      fetch: async () => new Response(
        JSON.stringify(unavailable ? { message: "auth unavailable" } : user),
        { status: unavailable ? 503 : 200, headers: { "Content-Type": "application/json" } },
      ),
    },
  });
  const lookup = () => client.auth.getUser("test-only-token");
  const failure = await resolvePresenceUser(lookup);
  assert.equal(failure.ok, false);
  if (failure.ok) return;
  assert.equal(failure.status, 503, "must not turn a temporary outage into a terminal 401");
  assert.deepEqual(
    await heartbeatOutcomeFromResponse(new Response(null, { status: failure.status }), retryAfterMs),
    { kind: "retry", retryAfterMs: 0 },
  );
  unavailable = false;
  assert.deepEqual(await resolvePresenceUser(lookup), { ok: true, user });
});

test("network failures, timeouts, rate limits and unknown auth failures return 503", async () => {
  for (const status of [undefined, 0, 408, 429, 500, 502, 503]) {
    const result = await resolvePresenceUser(async () => ({ data: { user: null }, error: { status } }));
    assert.deepEqual(result, { ok: false, status: 503, error: "presence is temporarily unavailable" });
  }
  assert.deepEqual(await resolvePresenceUser(async () => { throw new TypeError("fetch failed"); }), {
    ok: false, status: 503, error: "presence is temporarily unavailable",
  });
});

test("missing or rejected sessions return 401", async () => {
  for (const error of [null, { status: 400 }, { status: 401 }, { status: 403 }]) {
    assert.deepEqual(await resolvePresenceUser(async () => ({ data: { user: null }, error })), {
      ok: false, status: 401, error: "unauthenticated",
    });
  }
});

test("anonymous and embed accounts stay forbidden; eligible users retain their verified identity", async () => {
  for (const ineligible of [{ ...user, is_anonymous: true }, { ...user, user_metadata: { embed: "team" } }]) {
    assert.deepEqual(await resolvePresenceUser(async () => ({ data: { user: ineligible }, error: null })), {
      ok: false, status: 403, error: "presence is not available for this account",
    });
  }
  assert.deepEqual(await resolvePresenceUser(async () => ({ data: { user }, error: null })), { ok: true, user });
});
