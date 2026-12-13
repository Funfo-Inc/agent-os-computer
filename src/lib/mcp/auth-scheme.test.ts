import assert from "node:assert/strict";
import { test } from "node:test";

import { authorizationScheme } from "./auth-scheme";

test("any spelling of bearer becomes the canonical Bearer", () => {
  // Sentry's token endpoint answers `token_type: "bearer"`, and its MCP server
  // refuses `bearer <token>` as if no token were sent (probed 2026-09-28).
  assert.equal(authorizationScheme("bearer"), "Bearer");
  assert.equal(authorizationScheme("BEARER"), "Bearer");
  assert.equal(authorizationScheme(" Bearer "), "Bearer");
  assert.equal(authorizationScheme("Bearer"), "Bearer");
});

test("a missing token type defaults to Bearer", () => {
  assert.equal(authorizationScheme(undefined), "Bearer");
  assert.equal(authorizationScheme(null), "Bearer");
  assert.equal(authorizationScheme(""), "Bearer");
});

test("another scheme passes through untouched", () => {
  assert.equal(authorizationScheme("DPoP"), "DPoP");
});
