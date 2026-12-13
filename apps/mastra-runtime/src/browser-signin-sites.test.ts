import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { applySignInSitesChange, parseSignInSitesChange } from "./browser-signin-sites-routes.js";
import {
  MAX_SIGNIN_SITES,
  allowedSignInSites,
  changedSignInSites,
  pageSiteHost,
  signInSiteHost,
} from "./browser-signin-sites.js";
import { loadEnv } from "./config.js";
import {
  browserCredentialKey,
  browserMetaKey,
  loadRuntimeSecretStore,
  patchRuntimeSecrets,
  readBrowserCredentialMeta,
} from "./secrets.js";

// The same cases as src/lib/connections/browser-signin-sites.test.ts: the
// control plane writes the list, this side reads it.

test("a host is matched exactly: lowercased, trailing dot dropped, www folded, port kept", () => {
  assert.equal(signInSiteHost("https://www.Example.COM./login?x=1"), "example.com");
  assert.equal(signInSiteHost("example.com"), "example.com");
  assert.equal(signInSiteHost("www.example.com"), "example.com");
  assert.equal(signInSiteHost("accounts.google.com"), "accounts.google.com");
  assert.equal(signInSiteHost("https://login.account.rakuten.com/sso"), "login.account.rakuten.com");
  assert.equal(signInSiteHost("https://example.com:8443/"), "example.com:8443");
  assert.equal(signInSiteHost("https://example.com:443/"), "example.com");
  assert.equal(signInSiteHost("http://localhost:3000"), "localhost:3000");
  assert.equal(signInSiteHost("http://192.168.1.10/admin"), "192.168.1.10");
  // Only `www.` is folded, and only into a host that still has a dot.
  assert.equal(signInSiteHost("www2.example.com"), "www2.example.com");
  assert.equal(signInSiteHost("https://www.co/"), "www.co");
  // International names compare in their ASCII form, so look-alikes differ.
  assert.equal(signInSiteHost("https://bücher.example/"), "xn--bcher-kva.example");
});

test("a site that is a name, empty, or not a web address has no host", () => {
  for (const value of ["Rakuten", "https://Rakuten", "Acme Bank", "", "   ", null, undefined, "mailto:a@b.c", "ftp://example.com", "javascript:alert(1)"]) {
    assert.equal(signInSiteHost(value), null, String(value));
  }
});

test("only an http(s) page has a host to check", () => {
  assert.equal(pageSiteHost("https://www.example.com/x"), "example.com");
  assert.equal(pageSiteHost("http://example.com"), "example.com");
  for (const url of ["about:blank", "about:srcdoc", "data:text/html,x", "blob:https://example.com/1", "file:///etc/hosts", "chrome-error://chromewebdata/", "example.com", "", null]) {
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
  // A saved list wins, even an empty one: the owner removed the site.
  assert.deepEqual(allowedSignInSites({ site: "https://acme.test", sites: [] }), []);
  assert.deepEqual(
    allowedSignInSites({ site: "https://youtube.com", sites: ["youtube.com", "https://accounts.google.com/", "YouTube.com", "not a site"] }),
    ["youtube.com", "accounts.google.com"],
  );
});

test("a change removes, then adds at the end, without duplicates, capped", () => {
  assert.deepEqual(changedSignInSites(["a.test", "b.test"], { add: ["https://www.c.test/x", "a.test"], remove: ["www.b.test"] }), [
    "a.test",
    "c.test",
  ]);
  const many = Array.from({ length: MAX_SIGNIN_SITES + 5 }, (_, i) => `s${i}.test`);
  assert.equal(changedSignInSites([], { add: many }).length, MAX_SIGNIN_SITES);
});

test("the admin route's request is checked", () => {
  assert.deepEqual(parseSignInSitesChange({ agent: "browser-bot", label: "acme", add: ["login.acme.test"] }), {
    agent: "browser-bot",
    label: "acme",
    add: ["login.acme.test"],
    remove: [],
  });
  assert.equal(typeof parseSignInSitesChange({ agent: "../x", label: "acme", add: ["a.test"] }), "string");
  assert.equal(typeof parseSignInSitesChange({ agent: "bot", label: "", add: ["a.test"] }), "string");
  assert.equal(typeof parseSignInSitesChange({ agent: "bot", label: "acme" }), "string");
  assert.equal(typeof parseSignInSitesChange({ agent: "bot", label: "acme", add: "a.test" }), "string");
  assert.match(String(parseSignInSitesChange({ agent: "bot", label: "acme", add: ["Acme Bank"] })), /not a web address/);
  assert.equal(typeof parseSignInSitesChange(null), "string");
});

async function freshStore() {
  process.env.TENANT_ID = "test-tenant";
  process.env.FUNFO_GATEWAY_SECRET = "test-gateway-secret";
  process.env.MASTRA_ROOT = mkdtempSync(join(tmpdir(), "signin-sites-"));
  const env = loadEnv();
  return { env, store: await loadRuntimeSecretStore(env) };
}

test("the admin route writes the list into the sign-in's metadata and keeps the rest", async () => {
  const { env, store } = await freshStore();
  await patchRuntimeSecrets({
    env,
    store,
    namespace: "browser",
    patch: {
      [browserCredentialKey("browser-bot", "acme")]: "hunter2",
      // Saved before the list existed.
      [browserMetaKey("browser-bot", "acme")]: JSON.stringify({ username: "wei@example.com", site: "https://www.acme.test/login" }),
    },
  });

  const added = await applySignInSitesChange({
    env,
    store,
    change: { agent: "browser-bot", label: "acme", add: ["https://login.acme-sso.test/x"], remove: [] },
  });
  assert.deepEqual(added, { sites: ["acme.test", "login.acme-sso.test"] });
  assert.deepEqual(readBrowserCredentialMeta(store, "browser-bot", "ACME"), {
    username: "wei@example.com",
    site: "https://www.acme.test/login",
    sites: ["acme.test", "login.acme-sso.test"],
  });
  // Written to disk too: the fill tool reads the store fresh on every call.
  assert.deepEqual(readBrowserCredentialMeta(await loadRuntimeSecretStore(env), "browser-bot", "acme").sites, [
    "acme.test",
    "login.acme-sso.test",
  ]);

  const removed = await applySignInSitesChange({
    env,
    store,
    change: { agent: "browser-bot", label: "acme", add: [], remove: ["acme.test"] },
  });
  assert.deepEqual(removed, { sites: ["login.acme-sso.test"] });

  // No sign-in by that name: nothing is written.
  assert.equal(
    await applySignInSitesChange({ env, store, change: { agent: "browser-bot", label: "other", add: ["a.test"], remove: [] } }),
    null,
  );
  assert.equal(readBrowserCredentialMeta(store, "browser-bot", "other").sites, null);
});
