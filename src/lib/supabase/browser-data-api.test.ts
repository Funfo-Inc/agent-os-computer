import assert from "node:assert/strict";
import { test } from "node:test";

import { browserDataApi, sessionCookieName } from "./browser-data-api";

test("the cookie is named as supabase-js names it", () => {
  assert.equal(sessionCookieName("http://127.0.0.1:55331"), "sb-127-auth-token");
  assert.equal(sessionCookieName("https://example-project-ref.supabase.co"), "sb-example-project-ref-auth-token");
});

test("without a front door the browser uses the built address and the usual cookie", () => {
  assert.deepEqual(browserDataApi("https://ref.supabase.co", null), { url: "https://ref.supabase.co", cookieName: null });
});

test("behind the front door it uses the page's address and keeps the cookie the server reads", () => {
  assert.deepEqual(browserDataApi("http://127.0.0.1:55331", "http://127.0.0.1:3110"), {
    url: "http://127.0.0.1:3110",
    cookieName: "sb-127-auth-token",
  });
  // Opened at another address, the cookie still has the name the server reads.
  assert.deepEqual(browserDataApi("http://127.0.0.1:55331", "https://my-mac.example.test"), {
    url: "https://my-mac.example.test",
    cookieName: "sb-127-auth-token",
  });
});
