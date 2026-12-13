import assert from "node:assert/strict";
import { test } from "node:test";

import {
  OAUTH_LINK_TTL_MS,
  OAUTH_PAGE_COPY,
  oauthCallbackUrl,
  oauthConfirmPage,
  oauthPageLocale,
  oauthRefusalPage,
  oauthResultPage,
  oauthStartVerdict,
} from "./callback-rules";

const NOW = Date.parse("2026-11-14T12:00:00Z");
const fresh = NOW - 60_000;

test("a link works for fifteen minutes, and one with no start time has expired", () => {
  const base = { now: NOW, sessionUserId: "u1", starterUserId: "u1", confirmed: false };
  assert.equal(oauthStartVerdict({ ...base, startedAt: fresh }), "proceed");
  assert.equal(oauthStartVerdict({ ...base, startedAt: NOW - OAUTH_LINK_TTL_MS }), "proceed");
  assert.equal(oauthStartVerdict({ ...base, startedAt: NOW - OAUTH_LINK_TTL_MS - 1 }), "expired");
  assert.equal(oauthStartVerdict({ ...base, startedAt: null }), "expired");
  assert.equal(oauthStartVerdict({ ...base, startedAt: Number.NaN }), "expired");
  // Expiry comes first, whoever is asking and whatever they confirmed.
  assert.equal(oauthStartVerdict({ ...base, startedAt: null, sessionUserId: null, confirmed: true }), "expired");
});

test("a signed-in browser must be the person who started it", () => {
  const base = { now: NOW, startedAt: fresh, starterUserId: "u1" };
  assert.equal(oauthStartVerdict({ ...base, sessionUserId: "u1", confirmed: false }), "proceed");
  assert.equal(oauthStartVerdict({ ...base, sessionUserId: "u2", confirmed: false }), "other_person");
  // Saying yes does not turn someone else into the starter.
  assert.equal(oauthStartVerdict({ ...base, sessionUserId: "u2", confirmed: true }), "other_person");
});

test("a browser that is not signed in has to say yes first", () => {
  const base = { now: NOW, startedAt: fresh, starterUserId: "u1", sessionUserId: null };
  assert.equal(oauthStartVerdict({ ...base, confirmed: false }), "confirm");
  assert.equal(oauthStartVerdict({ ...base, confirmed: true }), "proceed");
});

test("the parameters come from the query of a GET and from the form of a POST", async () => {
  const get = await oauthCallbackUrl(new Request("https://app.test/api/gws/oauth/callback?code=c1&state=s1"));
  assert.equal(get.searchParams.get("code"), "c1");
  assert.equal(get.searchParams.get("state"), "s1");

  const form = new URLSearchParams({ code: "c2", state: "s2", confirm: "1", scope: "a b" });
  const post = await oauthCallbackUrl(
    new Request("https://app.test/api/gws/oauth/callback?code=ignored", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    }),
  );
  assert.equal(post.origin, "https://app.test");
  assert.equal(post.pathname, "/api/gws/oauth/callback");
  assert.equal(post.searchParams.get("code"), "c2", "the form wins; the query of a POST is not read");
  assert.equal(post.searchParams.get("confirm"), "1");
  assert.equal(post.searchParams.get("scope"), "a b");
});

test("the confirmation page names what is being connected and posts everything back", async () => {
  const params = new URLSearchParams({ code: "the-code", state: "the.state", scope: "a b" });
  const page = oauthConfirmPage({
    locale: "en",
    providerLabel: "Google Workspace",
    agentName: `Sales <script>alert(1)</script> "bot"`,
    computerName: "Acme & Co",
    starterName: "Alice",
    params,
    action: "/api/gws/oauth/callback",
  });
  assert.equal(page.status, 200);
  assert.equal(page.headers.get("cache-control"), "no-store");
  const html = await page.text();
  assert.match(html, /<h1>Connect Google Workspace\?<\/h1>/);
  // What it connects, to which agent, where, and who started it: one row each.
  assert.match(html, /<dt>Account<\/dt><dd>Google Workspace<\/dd>/);
  assert.match(html, /<dt>Agent<\/dt><dd>Sales &lt;script&gt;alert\(1\)&lt;\/script&gt; &quot;bot&quot;<\/dd>/);
  assert.match(html, /<dt>Agent computer<\/dt><dd>Acme &amp; Co<\/dd>/);
  assert.match(html, /<dt>Started by<\/dt><dd>Alice<\/dd>/);
  assert.doesNotMatch(html, /<script>alert/, "names are escaped");
  assert.match(html, /<form class="actions" method="post" action="\/api\/gws\/oauth\/callback">/);
  for (const [key, value] of params.entries()) {
    assert.ok(html.includes(`name="${key}" value="${value}"`), key);
  }
  assert.match(html, /name="confirm" value="1"/);
  assert.match(html, /Only continue if you started this yourself/);
  assert.match(html, /After you connect, this agent can act with your account\./);
});

test("the pages carry the sign-in screen's look, in light and dark", async () => {
  const html = await oauthConfirmPage({
    locale: "ja",
    providerLabel: "freee",
    agentName: "経理",
    computerName: "Acme",
    starterName: "Alice",
    params: new URLSearchParams({ code: "c", state: "s" }),
    action: "/api/freee/oauth/callback",
  }).text();
  assert.match(html, /<html lang="ja">/, "the language picks the CJK font family");
  assert.match(html, /src="\/images\/agent-os-mark\.svg"/, "the brand mark");
  assert.match(html, /linear-gradient\(115deg,#459fa5,#4a94da\)/, "the primary button's gradient");
  assert.match(html, /prefers-color-scheme:dark/, "a dark theme");
  assert.match(html, /Agent OS · \d{4}/, "the footer");
  // Both buttons state their own text color, so neither depends on the browser's theme.
  assert.match(html, /\.primary\{[^}]*color:var\(--button-primary-foreground\)/);
  assert.match(html, /\.outline\{[^}]*color:var\(--foreground\)/);
});

test("with no agent and no name, the page still says where the account goes", async () => {
  const html = await oauthConfirmPage({
    locale: "en",
    providerLabel: "freee",
    agentName: null,
    computerName: "Acme",
    starterName: null,
    params: new URLSearchParams({ code: "c", state: "s" }),
    action: "/api/freee/oauth/callback",
  }).text();
  assert.doesNotMatch(html, /<dt>Agent<\/dt>/, "no agent row for a person's own connection");
  assert.match(html, /<dt>Agent computer<\/dt><dd>Acme<\/dd>/);
  assert.match(html, /<dt>Started by<\/dt><dd>A member of this agent computer<\/dd>/);
  assert.match(html, /agents in this agent computer can act with your account/);
});

test("a refusal tells the window that opened it, and every language has its copy", async () => {
  const page = oauthRefusalPage({
    title: OAUTH_PAGE_COPY.en.expiredTitle,
    message: OAUTH_PAGE_COPY.en.expired,
    messageType: "funfo:gws-oauth",
    close: OAUTH_PAGE_COPY.en.close,
  });
  assert.equal(page.status, 400);
  const html = await page.text();
  assert.match(html, /postMessage\(\{ type: "funfo:gws-oauth", ok: false \}/);
  assert.match(html, /works for 15 minutes/);

  const keys = Object.keys(OAUTH_PAGE_COPY.en).sort();
  for (const locale of ["ja", "zh-CN"] as const) {
    assert.deepEqual(Object.keys(OAUTH_PAGE_COPY[locale]).sort(), keys, locale);
  }
  const lang = (value: string) => oauthPageLocale(new Request("https://app.test/", { headers: { "accept-language": value } }));
  assert.equal(lang("ja,en-US;q=0.9"), "ja");
  assert.equal(lang("zh-CN,zh;q=0.9"), "zh-CN");
  assert.equal(lang("fr-FR,fr;q=0.9"), "en");
});

test("the result page keeps its words and its behaviour, in the shared look", async () => {
  const ok = oauthResultPage({ ok: true, title: "GitHub connected", message: "The agent can now work with <repos>.", messageType: "funfo:github-oauth" });
  assert.equal(ok.status, 200);
  const okHtml = await ok.text();
  assert.match(okHtml, /GitHub connected<\/h1>/);
  assert.match(okHtml, /The agent can now work with &lt;repos&gt;\./);
  assert.match(okHtml, /postMessage\(\{ type: "funfo:github-oauth", ok: true \}/);
  assert.match(okHtml, /window\.close\(\); \}, 1500\)/);
  assert.match(okHtml, /src="\/images\/agent-os-mark\.svg"/);

  const failed = oauthResultPage({ ok: false, title: "GitHub connection failed", message: "state mismatch", messageType: "funfo:github-oauth" });
  assert.equal(failed.status, 400);
  const failedHtml = await failed.text();
  assert.match(failedHtml, /postMessage\(\{ type: "funfo:github-oauth", ok: false \}/);
  assert.match(failedHtml, /window\.close\(\); \}, 6000\)/);
  // A route that keeps a failure up longer can say so.
  const slow = await oauthResultPage({ ok: false, title: "x", message: "y", messageType: "z", failedCloseMs: 8000 }).text();
  assert.match(slow, /window\.close\(\); \}, 8000\)/);
});
