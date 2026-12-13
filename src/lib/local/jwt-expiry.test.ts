import assert from "node:assert/strict";
import { test } from "node:test";

import { jwtExpiryMs } from "./jwt-expiry";

const jwt = (claims: unknown) =>
  `${Buffer.from('{"alg":"none"}').toString("base64url")}.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.sig`;

test("reads exp as milliseconds", () => {
  assert.equal(jwtExpiryMs(jwt({ exp: 1_800_000_000 })), 1_800_000_000_000);
});

test("a token with no usable exp has no known expiry", () => {
  assert.equal(jwtExpiryMs(jwt({ sub: "x" })), null);
  assert.equal(jwtExpiryMs(jwt({ exp: "soon" })), null);
  assert.equal(jwtExpiryMs("not-a-jwt"), null);
  assert.equal(jwtExpiryMs("a.%%%.c"), null);
  assert.equal(jwtExpiryMs(""), null);
});
