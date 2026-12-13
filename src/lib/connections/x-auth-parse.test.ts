import assert from "node:assert/strict";
import { test } from "node:test";

import { agentScopedRuntimeSecretKey } from "@/lib/api/runtime-secret-keys";
import {
  oauth1Header,
  parseXKeys,
  verifyXKeys,
  xDmAccessFromSource,
  xHandleFromSource,
  xSourceStamp,
  xUserIdFromAccessToken,
} from "@/lib/connections/x-auth-parse";

const GOOD = {
  apiKey: "xvz1evFS4wEEPTGEFPHBog",
  apiSecret: "kAcSOqF21Fu85e7zjz7ZN2U4ZRhfV3WpwPAoE3Z7kBw",
  accessToken: "370773112-GmHxMAgYyLbNEtIKZeRNFsMKPR9EyMZeS9weJAEb",
  accessTokenSecret: "LswwdoUaIvS8ltyTt5jkRh4J50vUPVVHtR2YPi5kE",
};

// Two-package contract: this side writes `X_API_KEY__<SLUG>`, the runtime's
// x_* tools read it (apps/mastra-runtime/src/tools/x.test.ts pins the same).
test("per-agent X key names match the runtime's", () => {
  assert.equal(agentScopedRuntimeSecretKey("X_API_KEY", "social-x-c639fcc9"), "X_API_KEY__SOCIAL_X_C639FCC9");
});

test("accepts the four keys, tolerating quotes and NAME= prefixes", () => {
  const parsed = parseXKeys({
    apiKey: `  "${GOOD.apiKey}" `,
    apiSecret: `X_API_SECRET=${GOOD.apiSecret}`,
    accessToken: GOOD.accessToken,
    accessTokenSecret: GOOD.accessTokenSecret,
  });
  assert.deepEqual(parsed, { ok: true, keys: GOOD });
});

test("names the missing or mixed-up key", () => {
  assert.deepEqual(parseXKeys({ ...GOOD, apiSecret: "" }), {
    ok: false,
    error: "Consumer Secret (API Key Secret) is missing.",
  });
  const bearer = parseXKeys({ ...GOOD, accessToken: "AAAAAAAAAAAAAAAAAAAAAMLheAAAAAAA0%2BuSeid" });
  assert.equal(bearer.ok, false);
  assert.match(bearer.ok ? "" : bearer.error, /Bearer Token/);
  const clientId = parseXKeys({ ...GOOD, accessToken: "cHJvamVjdC1jbGllbnQtaWQtZXhhbXBsZQ" });
  assert.match(clientId.ok ? "" : clientId.error, /number, a dash/);
  // The mistake that cost a round trip in the first live test (2026-11-08).
  const tokenTwice = parseXKeys({ ...GOOD, accessTokenSecret: GOOD.accessToken });
  assert.match(tokenTwice.ok ? "" : tokenTwice.error, /holds an Access Token/);
  const otherToken = parseXKeys({ ...GOOD, accessTokenSecret: "999-SomeOtherAccessTokenValue123" });
  assert.match(otherToken.ok ? "" : otherToken.error, /holds an Access Token/);
  const keyTwice = parseXKeys({ ...GOOD, apiSecret: GOOD.apiKey });
  assert.match(keyTwice.ok ? "" : keyTwice.error, /Consumer Key was pasted twice/);
  const spaced = parseXKeys({ ...GOOD, apiKey: "two words here" });
  assert.match(spaced.ok ? "" : spaced.error, /doesn't look like an X Consumer Key/);
});

test("signs exactly like X's published example", () => {
  const header = oauth1Header({
    method: "POST",
    url: "https://api.twitter.com/1.1/statuses/update.json?include_entities=true",
    params: { status: "Hello Ladies + Gentlemen, a signed OAuth request!" },
    keys: GOOD,
    nonce: "kYjzVBB8Y0ZFabxSWbWovY3uYSQ2pTgmZeNu2VS4cg",
    timestamp: "1318622958",
  });
  assert.ok(header.includes(`oauth_signature="${encodeURIComponent("hCtSmYh+iHYCEqBWrE7C7hYmtUk=")}"`), header);
});

function answer(status: number, body: unknown, headers: Record<string, string> = {}) {
  return async () => new Response(JSON.stringify(body), { status, headers });
}

test("verifyXKeys names the account, and catches read-only tokens, wrong keys and no credits", async () => {
  assert.deepEqual(
    await verifyXKeys(GOOD, answer(200, { data: { username: "yourbrand" } }, { "x-access-level": "read-write" })),
    { ok: true, username: "yourbrand", accessLevel: "read-write" },
  );
  const withDms = await verifyXKeys(
    GOOD,
    answer(200, { data: { username: "b" } }, { "x-access-level": "read-write-directmessages" }),
  );
  assert.equal(withDms.ok && withDms.accessLevel, "read-write-directmessages");
  const readOnly = await verifyXKeys(GOOD, answer(200, { data: { username: "b" } }, { "x-access-level": "read" }));
  assert.match(readOnly.ok ? "" : readOnly.error, /regenerate the Access Token/);
  const wrong = await verifyXKeys(GOOD, answer(401, { title: "Unauthorized" }));
  assert.match(wrong.ok ? "" : wrong.error, /didn't accept these keys/);
  const broke = await verifyXKeys(GOOD, answer(402, { title: "Payment Required", detail: "CreditsDepleted" }));
  assert.match(broke.ok ? "" : broke.error, /no credits/);
  const offline = await verifyXKeys(GOOD, async () => {
    throw new Error("ECONNRESET");
  });
  assert.deepEqual(offline.ok ? null : offline.status, 502);
});

test("the connected handle and DM access ride the access token's source stamp", () => {
  const stamp = xSourceStamp("user-123", "yourbrand", "read-write-directmessages");
  assert.equal(stamp, "x-lane:user-123:read-write-directmessages:@yourbrand");
  assert.equal(xHandleFromSource(stamp), "@yourbrand");
  assert.equal(xDmAccessFromSource(stamp), true);
  assert.equal(xDmAccessFromSource(xSourceStamp("user-123", "yourbrand", "read-write")), false);
  assert.equal(xDmAccessFromSource(xSourceStamp("user-123", "yourbrand")), null, "unknown when X didn't say");
  assert.equal(xHandleFromSource(xSourceStamp("user-123", null)), null);
  assert.equal(xHandleFromSource(undefined), null);
  assert.equal(xUserIdFromAccessToken(GOOD.accessToken), "370773112");
});
