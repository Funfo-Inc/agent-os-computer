import assert from "node:assert/strict";
import { test } from "node:test";

import { postLoginPath } from "./redirect";

test("sign-in defaults to app entry and preserves local return destinations", () => {
  assert.equal(postLoginPath(undefined), "/app");
  assert.equal(postLoginPath(null), "/app");
  assert.equal(postLoginPath(""), "/app");
  for (const path of ["/", "/?lang=ja", "/acme/hq?thread=abc", "/invitations/token"]) {
    assert.equal(postLoginPath(path), path);
  }
});

test("untrusted return destinations cannot leave the origin", () => {
  for (const next of [
    "https://example.com", "//example.com", "/\\example.com", "/\n/example.com",
    "/\t/example.com", "javascript:alert(1)", ["/acme"], 1,
  ]) {
    assert.equal(postLoginPath(next), "/app");
  }
});
