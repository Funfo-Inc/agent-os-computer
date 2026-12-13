import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  MAX_SIGNIN_SITES,
  allowedSignInSites,
  changedSignInSites,
  pageSiteHost,
  signInSiteHost,
} from "./browser-signin-sites";

// The same cases as apps/mastra-runtime/src/browser-signin-sites.test.ts: this
// side writes the list, the agent computer reads it.

const MARKER = "/** At most this many allowed sites per sign-in. */";

test("the rules are the agent computer's, word for word", () => {
  const body = (path: string) => {
    const source = readFileSync(path, "utf8");
    const at = source.indexOf(MARKER);
    assert.ok(at >= 0, `${path} lost its marker`);
    return source.slice(at);
  };
  assert.equal(
    body("src/lib/connections/browser-signin-sites.ts"),
    body("apps/mastra-runtime/src/browser-signin-sites.ts"),
    "copy apps/mastra-runtime/src/browser-signin-sites.ts below the marker into the control plane's copy",
  );
});

test("a host is matched exactly: lowercased, trailing dot dropped, www folded, port kept", () => {
  assert.equal(signInSiteHost("https://www.Example.COM./login?x=1"), "example.com");
  assert.equal(signInSiteHost("example.com"), "example.com");
  assert.equal(signInSiteHost("www.example.com"), "example.com");
  assert.equal(signInSiteHost("accounts.google.com"), "accounts.google.com");
  assert.equal(signInSiteHost("https://example.com:8443/"), "example.com:8443");
  assert.equal(signInSiteHost("https://example.com:443/"), "example.com");
  assert.equal(signInSiteHost("http://localhost:3000"), "localhost:3000");
  assert.equal(signInSiteHost("www2.example.com"), "www2.example.com");
  assert.equal(signInSiteHost("https://www.co/"), "www.co");
  assert.equal(signInSiteHost("https://bücher.example/"), "xn--bcher-kva.example");
});

test("a site that is a name, empty, or not a web address has no host", () => {
  for (const value of ["Rakuten", "https://Rakuten", "Acme Bank", "", "   ", null, undefined, "mailto:a@b.c", "ftp://example.com", "javascript:alert(1)"]) {
    assert.equal(signInSiteHost(value), null, String(value));
  }
});

test("only an http(s) page has a host to check", () => {
  assert.equal(pageSiteHost("https://www.example.com/x"), "example.com");
  for (const url of ["about:blank", "about:srcdoc", "data:text/html,x", "blob:https://example.com/1", "file:///etc/hosts", "example.com", "", null]) {
    assert.equal(pageSiteHost(url), null, String(url));
  }
});

test("no suffix guessing: shared suffixes and look-alikes are other sites", () => {
  const allowed = allowedSignInSites({ site: "https://my-app.vercel.app", sites: null });
  assert.deepEqual(allowed, ["my-app.vercel.app"]);
  for (const url of ["https://evil.vercel.app/", "https://vercel.app/", "https://my-app.vercel.app.evil.test/", "https://sub.my-app.vercel.app/"]) {
    assert.ok(!allowed.includes(pageSiteHost(url)!), url);
  }
});

test("a sign-in saved before the list existed allows its site's host; one with no address allows nothing", () => {
  assert.deepEqual(allowedSignInSites({ site: "https://www.acme.test/login", sites: null }), ["acme.test"]);
  assert.deepEqual(allowedSignInSites({ site: "Acme Bank", sites: null }), []);
  assert.deepEqual(allowedSignInSites({ site: null, sites: null }), []);
  assert.deepEqual(allowedSignInSites({ site: "https://acme.test", sites: [] }), []);
});

test("a change removes, then adds at the end, without duplicates, capped", () => {
  assert.deepEqual(changedSignInSites(["a.test", "b.test"], { add: ["https://www.c.test/x", "a.test"], remove: ["www.b.test"] }), [
    "a.test",
    "c.test",
  ]);
  const many = Array.from({ length: MAX_SIGNIN_SITES + 5 }, (_, i) => `s${i}.test`);
  assert.equal(changedSignInSites([], { add: many }).length, MAX_SIGNIN_SITES);
});
