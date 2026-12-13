import assert from "node:assert/strict";
import { test } from "node:test";

import {
  agentBrowserSecretKeys,
  browserCredentialKey,
  browserMetaKey,
  browserTotpKey,
  credentialLabelFor,
  credentialLabelName,
  credentialLabelSegment,
  metaLabelFor,
  normalizeCredentialSegment,
  parseBrowserSecretKey,
} from "@/lib/connections/browser-credential-key";

/**
 * The store key `BROWSER_CRED__<SLUG>__<LABEL>` is written by the control plane
 * and read by the runtime (`browserCredentialKey` in
 * apps/mastra-runtime/src/secrets.ts). Nothing links the two at compile time,
 * and a mismatch is invisible until an agent reports that a credential it can
 * SEE in the list "doesn't exist" — so the round trip is worth pinning here.
 *
 * The load-bearing property is that `__` can only ever be the separator: both
 * segments collapse every run of non-alphanumerics to ONE underscore, so
 * neither half can contain a double underscore of its own.
 */

test("a label round-trips through the key", () => {
  const key = browserCredentialKey("browser-bot", "Acme Portal");
  assert.equal(key, "BROWSER_CRED__BROWSER_BOT__ACME_PORTAL");
  assert.equal(credentialLabelFor(key, "browser-bot"), "ACME_PORTAL");
});

test("neither segment can smuggle in a separator", () => {
  // Slugs and labels with runs of punctuation/spaces are the realistic input;
  // if a run survived as `__` the split would find the wrong boundary.
  for (const raw of ["a  b", "a--b", "a.._..b", "a @ b", "-lead", "trail-"]) {
    assert.ok(
      !normalizeCredentialSegment(raw).includes("__"),
      `${JSON.stringify(raw)} normalized into a double underscore`,
    );
  }
});

test("non-ASCII labels normalize to a shape the runtime's key validator accepts", () => {
  // The runtime validates each segment as `[A-Z0-9]+(?:_[A-Z0-9]+)*` — no
  // leading/trailing underscore. A Japanese-edged label used to normalize to
  // `HIS_`, building a key the agent computer rejected with an opaque 400.
  assert.equal(normalizeCredentialSegment("HISモバイル請求ポータル"), "HIS");
  assert.equal(
    browserCredentialKey("bot", "HISモバイル請求ポータル"),
    "BROWSER_CRED__BOT__HIS",
  );
  const RUNTIME_SEGMENT = /^[A-Z0-9]+(?:_[A-Z0-9]+)*$/;
  for (const raw of ["-lead", "trail-", "  both  ", "モバイルA", "A モバイル"]) {
    assert.match(normalizeCredentialSegment(raw), RUNTIME_SEGMENT, JSON.stringify(raw));
  }
  // An entirely non-alphanumeric name has nothing left to key on — callers
  // must reject it BEFORE building a key (`saveBrowserCredential`'s 422).
  assert.equal(normalizeCredentialSegment("パスワード"), "");
});

test("a label is only recovered for the agent that owns it", () => {
  const key = browserCredentialKey("agent-one", "shared-name");
  assert.equal(credentialLabelFor(key, "agent-one"), "SHARED_NAME");
  // Another agent's identically-named credential must not resolve — this is
  // what keeps one agent's saved passwords out of another's list.
  assert.equal(credentialLabelFor(key, "agent-two"), null);
});

test("a slug that is a prefix of another does not steal its credentials", () => {
  // `agent` vs `agent-two`: a naive startsWith on the slug alone would match
  // both. The trailing `__` in the prefix is what prevents it.
  const key = browserCredentialKey("agent-two", "portal");
  assert.equal(credentialLabelFor(key, "agent"), null);
  assert.equal(credentialLabelFor(key, "agent-two"), "PORTAL");
});

test("the legacy 2FA-seed key stays distinct so cleanup deletes the right row", () => {
  // Seeds are no longer saved, but `deleteBrowserCredential` still nulls the
  // legacy key. If the prefixes ever collided, that cleanup would delete the
  // password instead of the orphaned seed.
  const password = browserCredentialKey("bot", "acme");
  const seed = browserTotpKey("bot", "acme");
  assert.notEqual(password, seed);
  assert.equal(credentialLabelFor(password, "bot"), "ACME");
  assert.equal(credentialLabelFor(seed, "bot"), null);
});

test("labels differing only in punctuation are the SAME credential", () => {
  // Saving "Acme Portal" then "acme-portal" overwrites rather than creating a
  // near-duplicate the agent could pick the wrong one of.
  assert.equal(
    browserCredentialKey("bot", "Acme Portal"),
    browserCredentialKey("bot", "acme-portal"),
  );
});

test("the meta key is a third kind, paired by the same label", () => {
  const meta = browserMetaKey("browser-bot", "Acme Portal");
  assert.equal(meta, "BROWSER_META__BROWSER_BOT__ACME_PORTAL");
  assert.equal(metaLabelFor(meta, "browser-bot"), "ACME_PORTAL");
  // It never resolves as a password — display metadata must not be typed
  // into a page.
  assert.equal(credentialLabelFor(meta, "browser-bot"), null);
});

test("parseBrowserSecretKey recovers kind, slug segment and label for ANY agent", () => {
  // The keychain aggregates the whole namespace without knowing the agents up
  // front — the parsed slug segment is matched against the roster afterwards.
  assert.deepEqual(parseBrowserSecretKey("BROWSER_CRED__BROWSER_BOT__ACME_PORTAL"), {
    kind: "credential",
    slugSegment: "BROWSER_BOT",
    label: "ACME_PORTAL",
  });
  // A legacy seed row is deliberately NOT a keychain row anymore.
  assert.equal(parseBrowserSecretKey(browserTotpKey("bot", "acme")), null);
  assert.deepEqual(parseBrowserSecretKey(browserMetaKey("bot", "acme")), {
    kind: "meta",
    slugSegment: "BOT",
    label: "ACME",
  });
  // Unknown prefixes and malformed shapes are not keychain rows.
  assert.equal(parseBrowserSecretKey("EXA_API_KEY__BOT"), null);
  assert.equal(parseBrowserSecretKey("BROWSER_CRED__ONLY_ONE_SEPARATOR"), null);
  assert.equal(parseBrowserSecretKey("BROWSER_CRED____EMPTY"), null);
});

test("agentBrowserSecretKeys picks every key one agent holds, and only its", () => {
  // The purge on delete / ownership change must take the password, its
  // metadata and any legacy seed, for every label — and nothing of a sibling
  // whose slug merely starts the same, or of another namespace.
  const keys = [
    browserCredentialKey("bot", "Acme"),
    browserMetaKey("bot", "Acme"),
    browserTotpKey("bot", "Acme"),
    browserCredentialKey("bot", "Other Site"),
    browserCredentialKey("bot-two", "Acme"),
    browserMetaKey("bot-two", "Acme"),
    "BROWSER_CRED__BOT__",
    "EXA_API_KEY__BOT",
  ];
  assert.deepEqual(agentBrowserSecretKeys(keys, "bot"), [
    "BROWSER_CRED__BOT__ACME",
    "BROWSER_META__BOT__ACME",
    "BROWSER_TOTP__BOT__ACME",
    "BROWSER_CRED__BOT__OTHER_SITE",
  ]);
  assert.deepEqual(agentBrowserSecretKeys(keys, "bot-two"), [
    "BROWSER_CRED__BOT_TWO__ACME",
    "BROWSER_META__BOT_TWO__ACME",
  ]);
  // A slug with no usable segment must never match the whole namespace.
  assert.deepEqual(agentBrowserSecretKeys(keys, "---"), []);
});

test("a Japanese name keys to an encoded segment and reads back as itself", () => {
  // The name that refused a save on 2026-12-11: 「スズケン電子請求書」 has no
  // A–Z or 0–9, so the old rule keyed it to nothing.
  const segment = credentialLabelSegment("スズケン電子請求書");
  assert.match(segment, /^UTF8[A-Z2-7]+$/);
  assert.equal(credentialLabelName(segment), "スズケン電子請求書");
  const key = browserCredentialKey("browser-10e49508", "スズケン電子請求書");
  assert.equal(key, `BROWSER_CRED__BROWSER_10E49508__${segment}`);
  assert.equal(credentialLabelFor(key, "browser-10e49508"), "スズケン電子請求書");
  assert.equal(metaLabelFor(browserMetaKey("browser-10e49508", "スズケン電子請求書"), "browser-10e49508"), "スズケン電子請求書");
  assert.deepEqual(parseBrowserSecretKey(key), { kind: "credential", slugSegment: "BROWSER_10E49508", label: "スズケン電子請求書" });
  // Chinese and other scripts too; spaces are tidied, not part of the name.
  assert.equal(credentialLabelName(credentialLabelSegment("  电子 发票  ")), "电子 发票");
  assert.equal(credentialLabelSegment("电子  发票"), credentialLabelSegment("电子 发票"));
});

test("the segment is idempotent, so a name passed back from a listing finds the same key", () => {
  for (const name of ["スズケン電子請求書", "Acme login", "HISモバイル請求ポータル"]) {
    const segment = credentialLabelSegment(name);
    assert.equal(credentialLabelSegment(segment), segment, name);
    assert.equal(credentialLabelSegment(credentialLabelName(segment)), segment, name);
  }
});

test("names with any A–Z or 0–9 keep the key they always had", () => {
  assert.equal(credentialLabelSegment("Acme login"), "ACME_LOGIN");
  assert.equal(credentialLabelSegment("HISモバイル請求ポータル"), "HIS");
  assert.equal(credentialLabelName("ACME_LOGIN"), "ACME_LOGIN");
  // A plain label that merely starts with UTF8 reads as itself.
  assert.equal(credentialLabelName("UTF8"), "UTF8");
  assert.equal(credentialLabelName("UTF8_NOTES"), "UTF8_NOTES");
  assert.equal(credentialLabelName("UTF8ABC"), "UTF8ABC");
});

test("a name with no letter or number in any script keys to nothing", () => {
  assert.equal(credentialLabelSegment("---"), "");
  assert.equal(credentialLabelSegment("   "), "");
  assert.equal(credentialLabelSegment("・・・"), "");
});

test("the runtime keys a Japanese name exactly as the control plane does", () => {
  // Pinned in apps/mastra-runtime/src/browser-secrets.test.ts too: the two
  // planes share no module, so this literal IS the contract.
  assert.equal(browserCredentialKey("browser-bot", "スズケン電子請求書"), "BROWSER_CRED__BROWSER_BOT__UTF84OBLTY4CXLRYFMPDQOZ6TG534WWZB2FLRPTLDAXGTO4A");
});
