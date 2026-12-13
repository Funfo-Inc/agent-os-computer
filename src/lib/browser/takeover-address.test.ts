import assert from "node:assert/strict";
import { test } from "node:test";

import { normalizeAddressInput } from "./takeover-client";

// What the address bar in the takeover view does with whatever was typed. The
// runtime still validates the result (http(s) only), so this is about matching
// what people expect an address bar to mean — above all, never a dead end.

test("an absolute URL is taken as written", () => {
  assert.equal(
    normalizeAddressInput("https://jp.mercari.com/mypage"),
    "https://jp.mercari.com/mypage",
  );
  assert.equal(normalizeAddressInput("  http://example.test/a  "), "http://example.test/a");
});

test("a bare host gets https, ports and paths included", () => {
  assert.equal(normalizeAddressInput("mercari.com"), "https://mercari.com/");
  assert.equal(normalizeAddressInput("jp.mercari.com/mypage"), "https://jp.mercari.com/mypage");
  // A port alone must not be mistaken for a scheme.
  assert.equal(normalizeAddressInput("example.test:8443/a"), "https://example.test:8443/a");
});

test("this computer gets http: what answers there is a dev server, and none speak https", () => {
  assert.equal(normalizeAddressInput("localhost:3000"), "http://localhost:3000/");
  assert.equal(normalizeAddressInput("localhost:5173/admin?tab=1"), "http://localhost:5173/admin?tab=1");
  assert.equal(normalizeAddressInput("127.0.0.1:8080"), "http://127.0.0.1:8080/");
  assert.equal(normalizeAddressInput("[::1]:3000"), "http://[::1]:3000/");
  assert.equal(normalizeAddressInput("app.localhost:3000"), "http://app.localhost:3000/");
  assert.equal(normalizeAddressInput("localhost"), "http://localhost/");
  // Said outright, https is taken as written.
  assert.equal(normalizeAddressInput("https://localhost:3000"), "https://localhost:3000");
  // And a name that only starts like it is an ordinary site.
  assert.equal(normalizeAddressInput("localhost.example.com"), "https://localhost.example.com/");
  assert.equal(normalizeAddressInput("127.example.com"), "https://127.example.com/");
});

test("anything that isn't a URL becomes a search, so the box is never a dead end", () => {
  assert.equal(
    normalizeAddressInput("mercari login"),
    "https://duckduckgo.com/?q=mercari%20login",
  );
  // A single bare word is a search too — `notahost` is not a hostname anyone means.
  assert.equal(normalizeAddressInput("weather"), "https://duckduckgo.com/?q=weather");
  assert.equal(normalizeAddressInput("メルカリ ログイン"), "https://duckduckgo.com/?q=%E3%83%A1%E3%83%AB%E3%82%AB%E3%83%AA%20%E3%83%AD%E3%82%B0%E3%82%A4%E3%83%B3");
});

test("empty input asks for nothing", () => {
  assert.equal(normalizeAddressInput(""), null);
  assert.equal(normalizeAddressInput("   "), null);
});

test("a refused scheme is passed through VERBATIM for the runtime to reject", () => {
  // Deliberate: the runtime is the authoritative gate (a hand-rolled client
  // could skip this function entirely), so this must not quietly rewrite a
  // `file:` URL into something that looks safe.
  assert.equal(normalizeAddressInput("file:///etc/passwd"), "file:///etc/passwd");
});
