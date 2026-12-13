import assert from "node:assert/strict";
import { test } from "node:test";

import { agentScopedRuntimeSecretKey } from "@/lib/api/runtime-secret-keys";
import {
  FACEBOOK_GRAPH_BASE,
  connectFacebookPage,
  facebookAppSecretProof,
  facebookPageFromSource,
  facebookSourceStamp,
  parseFacebookKeys,
  type FetchLike,
} from "@/lib/connections/facebook-auth-parse";

const APP_ID = "1234567890123456";
const APP_SECRET = "0123456789abcdef0123456789abcdef";
const USER_TOKEN = `EAAB${"x".repeat(150)}`;
const KEYS = { appId: APP_ID, appSecret: APP_SECRET, userToken: USER_TOKEN };
const ALL_SCOPES = [
  "pages_show_list",
  "pages_read_engagement",
  "pages_manage_posts",
  "pages_read_user_content",
  "pages_manage_engagement",
];

// Two-package contract: this side writes `FACEBOOK_PAGE_TOKEN__<SLUG>`, the
// runtime's facebook_* tools read it (apps/mastra-runtime/src/tools/facebook.test.ts
// pins the same).
test("per-agent Facebook key names match the runtime's", () => {
  assert.equal(
    agentScopedRuntimeSecretKey("FACEBOOK_PAGE_TOKEN", "social-fb-c639fcc9"),
    "FACEBOOK_PAGE_TOKEN__SOCIAL_FB_C639FCC9",
  );
});

test("accepts the three values, tolerating quotes and NAME= prefixes", () => {
  const parsed = parseFacebookKeys({ appId: ` "${APP_ID}" `, appSecret: `FB_SECRET=${APP_SECRET}`, userToken: USER_TOKEN });
  assert.deepEqual(parsed, { ok: true, keys: KEYS });
});

test("names the field a common mix-up landed in", () => {
  const bad = (patch: Partial<typeof KEYS>) => {
    const parsed = parseFacebookKeys({ ...KEYS, ...patch });
    assert.equal(parsed.ok, false);
    return parsed.ok ? "" : parsed.error;
  };
  assert.match(bad({ appId: "my-app" }), /App ID is a number/);
  assert.match(bad({ appSecret: USER_TOKEN }), /App Secret field holds an access token/);
  assert.match(bad({ userToken: `${APP_ID}|${APP_SECRET}` }), /app token/);
  assert.match(bad({ appSecret: APP_ID }), /pasted twice/);
  assert.match(bad({ userToken: "short" }), /doesn't look like a Facebook access token/);
  assert.match(bad({ userToken: "" }), /access token is missing/);
});

type Route = { status?: number; body: unknown };

/** A Graph API that answers by path, recording each call. */
function fakeGraph(routes: Record<string, Route | ((url: URL) => Route)>): { fetch: FetchLike; calls: URL[] } {
  const calls: URL[] = [];
  const fetch: FetchLike = async (raw) => {
    const url = new URL(raw);
    calls.push(url);
    const path = url.pathname.replace(/^\/v\d+\.\d+/, "");
    const route = routes[path];
    if (!route) return new Response(JSON.stringify({ error: { message: `no route ${path}` } }), { status: 404 });
    const answer = typeof route === "function" ? route(url) : route;
    return new Response(JSON.stringify(answer.body), { status: answer.status ?? 200 });
  };
  return { fetch, calls };
}

const DEBUG_OK = {
  body: { data: { app_id: APP_ID, type: "USER", is_valid: true, expires_at: 1_800_000_000, scopes: ALL_SCOPES } },
};
const EXCHANGE_OK = { body: { access_token: "LONG-LIVED", token_type: "bearer" } };
const PAGE_READ = (url: URL): Route => ({
  body: { id: url.pathname.split("/").pop(), name: url.pathname.endsWith("/111") ? "Sakura Cafe" : "Other Page", link: "https://www.facebook.com/cafe" },
});

test("swaps an Explorer token for a Page token that doesn't expire, and names the Page", async () => {
  const { fetch, calls } = fakeGraph({
    "/debug_token": DEBUG_OK,
    "/oauth/access_token": EXCHANGE_OK,
    "/me/accounts": { body: { data: [{ id: "111", name: "Sakura Cafe", access_token: "PAGE-TOKEN", tasks: ["CREATE_CONTENT", "MODERATE"] }] } },
    "/111": PAGE_READ,
  });
  const result = await connectFacebookPage(KEYS, null, fetch);
  assert.deepEqual(result, {
    ok: true,
    page: { id: "111", name: "Sakura Cafe", url: "https://www.facebook.com/cafe" },
    pageToken: "PAGE-TOKEN",
    commentsAccess: true,
    settingsAccess: false,
  });
  assert.ok(calls[0]!.toString().startsWith(`${FACEBOOK_GRAPH_BASE}/debug_token`));
  assert.equal(calls[0]!.searchParams.get("access_token"), `${APP_ID}|${APP_SECRET}`);
  const exchange = calls[1]!;
  assert.equal(exchange.searchParams.get("grant_type"), "fb_exchange_token");
  assert.equal(exchange.searchParams.get("fb_exchange_token"), USER_TOKEN);
  // The Pages are listed with the LONG-LIVED token, so their tokens don't expire.
  assert.equal(calls[2]!.searchParams.get("access_token"), "LONG-LIVED");
  assert.equal(calls[2]!.searchParams.get("appsecret_proof"), facebookAppSecretProof("LONG-LIVED", APP_SECRET));
  assert.equal(calls[3]!.searchParams.get("access_token"), "PAGE-TOKEN");
});

test("asks the person to choose when the token manages several Pages, then takes the chosen one", async () => {
  const routes = {
    "/debug_token": DEBUG_OK,
    "/oauth/access_token": EXCHANGE_OK,
    "/me/accounts": {
      body: {
        data: [
          { id: "111", name: "Sakura Cafe", category: "Cafe", access_token: "T1", tasks: ["CREATE_CONTENT"] },
          { id: "222", name: "Other Page", access_token: "T2", tasks: ["CREATE_CONTENT"] },
          { id: "333", name: "Analyst only", access_token: "T3", tasks: ["ANALYZE"] },
        ],
      },
    },
    "/111": PAGE_READ,
    "/222": PAGE_READ,
  };
  const first = await connectFacebookPage(KEYS, null, fakeGraph(routes).fetch);
  assert.deepEqual(first, {
    ok: "choose",
    pages: [
      { id: "111", name: "Sakura Cafe", category: "Cafe" },
      { id: "222", name: "Other Page", category: null },
    ],
  });
  const second = await connectFacebookPage(KEYS, "222", fakeGraph(routes).fetch);
  assert.ok(second.ok === true && second.pageToken === "T2" && second.page.name === "Other Page");
  const refused = await connectFacebookPage(KEYS, "333", fakeGraph(routes).fetch);
  assert.ok(refused.ok === false && /isn't one this token can post on/.test(refused.error));
});

test("says what to fix when the check fails", async () => {
  const connect = async (debug: Route, extra: Record<string, Route> = {}) => {
    const result = await connectFacebookPage(KEYS, null, fakeGraph({ "/debug_token": debug, ...extra }).fetch);
    assert.equal(result.ok, false);
    return result.ok === false ? result.error : "";
  };
  assert.match(
    await connect({ status: 400, body: { error: { message: "Invalid OAuth access token signature.", code: 190 } } }),
    /App ID and App Secret together/,
  );
  assert.match(await connect({ body: { data: { app_id: APP_ID, is_valid: false } } }), /expired/);
  assert.match(await connect({ body: { data: { app_id: "999", type: "USER", is_valid: true, scopes: ALL_SCOPES } } }), /different app/);
  assert.match(
    await connect({ body: { data: { app_id: APP_ID, type: "USER", is_valid: true, scopes: ["pages_show_list"] } } }),
    /missing `pages_read_engagement`, `pages_manage_posts`/,
  );
  assert.match(
    await connect({ body: { data: { app_id: APP_ID, type: "PAGE", is_valid: true, expires_at: 1_800_000_000, scopes: ALL_SCOPES } } }),
    /Page token, and it expires/,
  );
  assert.match(
    await connect(DEBUG_OK, { "/oauth/access_token": EXCHANGE_OK, "/me/accounts": { body: { data: [] } } }),
    /No Page this token can post on/,
  );
});

test("takes a Page token that never expires as it is", async () => {
  const { fetch, calls } = fakeGraph({
    "/debug_token": {
      body: { data: { app_id: APP_ID, type: "PAGE", is_valid: true, expires_at: 0, profile_id: "111", scopes: ALL_SCOPES.slice(0, 3) } },
    },
    "/111": PAGE_READ,
  });
  const result = await connectFacebookPage(KEYS, null, fetch);
  assert.ok(result.ok === true);
  assert.equal(result.pageToken, USER_TOKEN);
  assert.equal(result.commentsAccess, false);
  assert.equal(result.settingsAccess, false);
  assert.equal(calls.length, 2, "no exchange and no Page list for a Page token");
});

test("the source stamp carries the Page and what the token may do, whatever the name holds", () => {
  const stamp = facebookSourceStamp("user-1", { id: "111", name: "Café: 内田 / Spectrum" }, { commentsAccess: true, settingsAccess: true });
  assert.equal(stamp.split(":")[3], "posts+comments+settings");
  assert.deepEqual(facebookPageFromSource(stamp), {
    pageId: "111",
    pageName: "Café: 内田 / Spectrum",
    commentsAccess: true,
    settingsAccess: true,
  });
  assert.deepEqual(
    facebookPageFromSource(facebookSourceStamp("user-1", { id: "222", name: "Plain" }, { commentsAccess: false, settingsAccess: false })),
    { pageId: "222", pageName: "Plain", commentsAccess: false, settingsAccess: false },
  );
  assert.equal(facebookPageFromSource("x-lane:user-1:@brand"), null);
  assert.equal(facebookPageFromSource(null), null);
});

test("a token with pages_manage_metadata may change the Page's settings", async () => {
  const { fetch } = fakeGraph({
    "/debug_token": {
      body: { data: { app_id: APP_ID, type: "USER", is_valid: true, expires_at: 1_800_000_000, scopes: [...ALL_SCOPES, "pages_manage_metadata"] } },
    },
    "/oauth/access_token": EXCHANGE_OK,
    "/me/accounts": { body: { data: [{ id: "111", name: "Sakura Cafe", access_token: "PAGE-TOKEN", tasks: ["CREATE_CONTENT"] }] } },
    "/111": PAGE_READ,
  });
  const result = await connectFacebookPage(KEYS, null, fetch);
  assert.ok(result.ok === true && result.settingsAccess === true);
});
