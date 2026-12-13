import assert from "node:assert/strict";
import { test } from "node:test";

import {
  BROWSER_PASSWORD_MASK,
  applyRuntimeSecretsToEnv,
  browserCredentialKey,
  browserCredentialLabel,
  browserMetaKey,
  credentialLabelName,
  credentialLabelSegment,
  isBrowserCredentialKey,
  isBrowserMetaKey,
  isBrowserTotpKey,
  listBrowserCredentialLabels,
  listRuntimeSecretStatuses,
  normalizeSecretKeySegment,
  parseBrowserCredentialMeta,
  readBrowserCredentialMeta,
  validateRuntimeSecretPatch,
  type RuntimeSecretStore,
} from "./secrets";

/**
 * Saved website sign-ins (`browser` namespace). The properties here are the
 * ones that make the lane worth having — if any of them stops holding, a
 * password becomes readable somewhere it wasn't before.
 *
 * ⚠️ This file lives under apps/mastra-runtime/src/**, which CI's root
 * `pnpm test` glob does NOT cover (only `pnpm typecheck:runtime` reaches this
 * directory). Run `npm --prefix apps/mastra-runtime test` when touching it.
 */

test("browser credentials are NEVER mirrored into process.env", () => {
  // The whole point of the namespace: a website password must not become
  // readable by anything that can read the environment. `shouldApplyToEnv` is
  // private, so assert through the function that uses it.
  const key = browserCredentialKey("browser-bot", "acme");
  delete process.env[key];
  applyRuntimeSecretsToEnv({
    path: "/dev/null",
    payload: {
      version: 1,
      records: {
        browser: { [key]: { value: "hunter2", updatedAt: new Date(0).toISOString() } },
      },
    },
  });
  assert.equal(process.env[key], undefined, "a browser credential reached process.env");
});

test("the browser namespace accepts credential keys and rejects anything else", () => {
  const ok = validateRuntimeSecretPatch("browser", {
    [browserCredentialKey("bot", "acme")]: "secret",
  });
  assert.equal(typeof ok, "object", `expected acceptance, got ${JSON.stringify(ok)}`);

  // An arbitrary env-style name must not become a browser secret — the
  // namespace has no `null` allowlist, unlike `catalog`.
  const bad = validateRuntimeSecretPatch("browser", { OPENAI_API_KEY: "sk-..." });
  assert.equal(typeof bad, "string");
});

test("a credential key round-trips to its label, scoped to one agent", () => {
  const key = browserCredentialKey("browser-bot", "Acme Portal");
  assert.ok(isBrowserCredentialKey(key));
  assert.equal(browserCredentialLabel(key, "browser-bot"), "ACME_PORTAL");
  // Another agent must not resolve it — one agent's saved passwords are not
  // another's, the same way their browser profiles are separate.
  assert.equal(browserCredentialLabel(key, "other-bot"), null);
  // Nor may a slug that is a prefix of the owner's.
  assert.equal(browserCredentialLabel(browserCredentialKey("bot-two", "p"), "bot"), null);
});

test("neither key segment can contain the separator", () => {
  // `__` splits slug from label; if a run of punctuation survived as `__` the
  // boundary would move and one credential would read as another.
  for (const raw of ["a  b", "a--b", "a.._..b", " lead", "trail "]) {
    assert.ok(!normalizeSecretKeySegment(raw).includes("__"), raw);
  }
});

test("a label with non-ASCII edges builds a key the PUT validator accepts", () => {
  // Non-alphanumerics collapse to `_` and edge underscores are stripped —
  // without the strip, a Japanese label like this one normalized to `HIS_`
  // and the control plane's save died with a 400 from this validator.
  const key = browserCredentialKey("bot", "HISモバイル請求ポータル");
  assert.equal(key, "BROWSER_CRED__BOT__HIS");
  assert.ok(isBrowserCredentialKey(key));
  assert.equal(typeof validateRuntimeSecretPatch("browser", { [key]: "secret" }), "object");
  assert.equal(browserCredentialLabel(key, "bot"), "HIS");
});

test("the CP and runtime agree on the key shape", () => {
  // Mirrors src/lib/connections/browser-credential-key.ts verbatim. The two
  // planes have no shared module, so these literals ARE the contract.
  assert.equal(browserCredentialKey("browser-bot", "Acme Portal"), "BROWSER_CRED__BROWSER_BOT__ACME_PORTAL");
  // A name with no A–Z or 0–9 is encoded the same way on both sides.
  assert.equal(browserCredentialKey("browser-bot", "スズケン電子請求書"), "BROWSER_CRED__BROWSER_BOT__UTF84OBLTY4CXLRYFMPDQOZ6TG534WWZB2FLRPTLDAXGTO4A");
});

test("a Japanese name keys to a valid key and lists back as itself", () => {
  const key = browserCredentialKey("bot", "スズケン電子請求書");
  assert.ok(isBrowserCredentialKey(key));
  assert.equal(typeof validateRuntimeSecretPatch("browser", { [key]: "secret" }), "object");
  assert.equal(browserCredentialLabel(key, "bot"), "スズケン電子請求書");
  // The encoded segment passed back in finds the same key.
  assert.equal(browserCredentialKey("bot", key.split("__")[2]!), key);
  // Older labels keep their keys; a name with no letter at all keys nothing.
  assert.equal(browserCredentialKey("bot", "HISモバイル請求ポータル"), "BROWSER_CRED__BOT__HIS");
  assert.equal(credentialLabelSegment("---"), "");
  assert.equal(credentialLabelName("UTF8_NOTES"), "UTF8_NOTES");
});

function storeWith(records: Record<string, string>): RuntimeSecretStore {
  const at = new Date(0).toISOString();
  return {
    path: "/dev/null",
    payload: {
      version: 1,
      records: {
        browser: Object.fromEntries(
          Object.entries(records).map(([key, value]) => [key, { value, updatedAt: at }]),
        ),
      },
    },
  };
}

test("meta keys are accepted, parsed, and exposed in the clear — but only meta keys", () => {
  const meta = browserMetaKey("bot", "acme");
  assert.ok(isBrowserMetaKey(meta) && !isBrowserCredentialKey(meta));
  assert.equal(meta, "BROWSER_META__BOT__ACME");
  assert.equal(
    typeof validateRuntimeSecretPatch("browser", { [meta]: JSON.stringify({ username: "a@b.c" }) }),
    "object",
  );

  const store = storeWith({
    [browserCredentialKey("bot", "acme")]: "hunter2",
    [meta]: JSON.stringify({ username: "a@b.c", site: "https://acme.test/login" }),
  });
  const statuses = listRuntimeSecretStatuses(store, "browser");
  const metaRow = statuses.find((row) => row.key === meta);
  const credRow = statuses.find((row) => row.key !== meta);
  // The keychain needs the username readable; the password must stay masked.
  assert.equal(metaRow?.value, JSON.stringify({ username: "a@b.c", site: "https://acme.test/login" }));
  assert.equal(credRow?.value, undefined, "a password value leaked into the status listing");

  assert.deepEqual(readBrowserCredentialMeta(store, "bot", "acme"), {
    username: "a@b.c",
    site: "https://acme.test/login",
    // Saved before allowed sites existed: no list of its own.
    sites: null,
  });
  // Another agent's meta is not this agent's.
  assert.deepEqual(readBrowserCredentialMeta(store, "other", "acme"), {
    username: null,
    site: null,
    sites: null,
  });
});

test("a website password lists with no characters of its own; a key keeps its first and last 4", () => {
  const password = "correct-horse-battery-staple";
  const store = storeWith({
    [browserCredentialKey("bot", "acme")]: password,
    [browserMetaKey("bot", "acme")]: JSON.stringify({ username: "a@b.c" }),
  });
  store.payload.records.llm = { OPENAI_API_KEY: { value: "sk-abcdefghijklmnopqrstuvwxyz", updatedAt: new Date(0).toISOString() } };
  const credRow = listRuntimeSecretStatuses(store, "browser").find((row) => isBrowserCredentialKey(row.key));
  assert.equal(credRow?.masked, BROWSER_PASSWORD_MASK);
  for (const part of [password.slice(0, 4), password.slice(-4)]) {
    assert.ok(!credRow?.masked.includes(part), `the listing showed "${part}" of the password`);
  }
  // Other namespaces are unchanged: a long key still shows its ends.
  assert.equal(listRuntimeSecretStatuses(store, "llm")[0]?.masked, `sk-a${"*".repeat(21)}wxyz`);
});

test("a malformed meta blob degrades to empty instead of breaking the credential", () => {
  // Unreadable: an empty list, so a fill asks rather than types anywhere.
  assert.deepEqual(parseBrowserCredentialMeta("not json"), { username: null, site: null, sites: [] });
  assert.deepEqual(parseBrowserCredentialMeta(""), { username: null, site: null, sites: null });
  assert.deepEqual(parseBrowserCredentialMeta(JSON.stringify({ username: "  " })), {
    username: null,
    site: null,
    sites: null,
  });
  const store = storeWith({
    [browserCredentialKey("bot", "acme")]: "hunter2",
    [browserMetaKey("bot", "acme")]: "{{corrupt",
  });
  const rows = listBrowserCredentialLabels(store, "bot");
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.label, "ACME");
  assert.equal(rows[0]?.username, null);
});

test("the label listing carries the username but never the password", () => {
  const store = storeWith({
    [browserCredentialKey("bot", "acme")]: "hunter2",
    [browserMetaKey("bot", "acme")]: JSON.stringify({ username: "a@b.c" }),
  });
  const rows = listBrowserCredentialLabels(store, "bot");
  assert.deepEqual(rows, [
    { label: "ACME", updatedAt: new Date(0).toISOString(), username: "a@b.c" },
  ]);
  // A meta blob alone must not invent a credential row.
  const metaOnly = storeWith({
    [browserMetaKey("bot", "solo")]: JSON.stringify({ username: "x@y.z" }),
  });
  assert.equal(listBrowserCredentialLabels(metaOnly, "bot").length, 0);
});

test("meta never reaches process.env either — the browser namespace is store-only", () => {
  const meta = browserMetaKey("bot", "acme");
  delete process.env[meta];
  applyRuntimeSecretsToEnv(storeWith({ [meta]: JSON.stringify({ username: "a@b.c" }) }));
  assert.equal(process.env[meta], undefined);
});

test("the retired 2FA-seed key shape is still deletable, and still store-only", () => {
  // Seeds are no longer saved or read, but rows written before the removal
  // must remain deletable: the validator keeps accepting the legacy shape so
  // the control plane's cleanup patch (value: null) doesn't error.
  const seed = "BROWSER_TOTP__BOT__ACME";
  assert.ok(isBrowserTotpKey(seed));
  assert.equal(typeof validateRuntimeSecretPatch("browser", { [seed]: null }), "object");
  delete process.env[seed];
  applyRuntimeSecretsToEnv({
    path: "/dev/null",
    payload: {
      version: 1,
      records: {
        browser: { [seed]: { value: "GEZDGNBVGY3TQOJQ", updatedAt: new Date(0).toISOString() } },
      },
    },
  });
  assert.equal(process.env[seed], undefined, "a legacy 2FA seed reached process.env");
});
