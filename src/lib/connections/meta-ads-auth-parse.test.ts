import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  META_ADS_APP_TOKEN,
  META_ADS_CHANGE_WORD,
  META_ADS_INVALID_TOKEN,
  META_ADS_MCP_URL,
  META_ADS_NO_TOOLS,
  META_ADS_READ_NAME,
  META_ADS_REFUSED,
  META_ADS_TOKEN_KEY,
  askMetaAdsServer,
  fetchMetaAdsTokenDetails,
  isMetaAdsReadTool,
  judgeMetaAdsAnswer,
  metaAdsAccessFrom,
  metaAdsInfoFromSource,
  metaAdsSourceStamp,
  metaAdsTokenExpired,
  normalizeMetaAdsToken,
  parseMetaAdsTokenDetails,
  type FetchLike,
} from "./meta-ads-auth-parse";

const TOKEN = `EAA${"b".repeat(60)}`;
const RUNTIME_SOURCE = readFileSync(
  new URL("../../../apps/mastra-runtime/src/tools/meta-ads.ts", import.meta.url),
  "utf8",
);

// --- the pasted token ---------------------------------------------------------

test("a pasted token is trimmed and kept whole", () => {
  assert.deepEqual(normalizeMetaAdsToken(`  ${TOKEN}\n`), { ok: true, token: TOKEN });
});

test("what isn't a Meta user or system-user token is refused before Meta is asked", () => {
  assert.deepEqual(normalizeMetaAdsToken(""), { ok: false, error: "The token is required." });
  assert.deepEqual(normalizeMetaAdsToken(undefined), { ok: false, error: "The token is required." });
  // An app token is "<app id>|<secret>": Meta's ads server takes none.
  assert.deepEqual(normalizeMetaAdsToken("1234567890|abcdefabcdef"), { ok: false, error: META_ADS_APP_TOKEN });
  for (const bad of ["EAAshort", "sk-" + "a".repeat(60), `EAA${"b".repeat(30)} ${"b".repeat(30)}`, "Bearer " + TOKEN]) {
    assert.deepEqual(normalizeMetaAdsToken(bad), { ok: false, error: META_ADS_INVALID_TOKEN }, bad);
  }
});

// --- reads and changes ---------------------------------------------------------

test("the read/change patterns are the ones the agent computer uses", () => {
  // The agent computer decides what an agent may call in a task's run; this
  // file counts the change tools at connect. One source, or the card would
  // say "reports only" for a token the agent then changes ads with.
  const runtimePattern = (name: string) => {
    const match = new RegExp(`const ${name} =\\s*(/.+/);`).exec(RUNTIME_SOURCE);
    assert.ok(match, `${name} not found in the agent computer's meta-ads.ts`);
    return match[1];
  };
  assert.equal(runtimePattern("READ_NAME"), String(META_ADS_READ_NAME));
  assert.equal(runtimePattern("CHANGE_WORD"), String(META_ADS_CHANGE_WORD));
});

test("the constants both sides agree on by name", () => {
  assert.ok(RUNTIME_SOURCE.includes(`META_ADS_MCP_URL = "${META_ADS_MCP_URL}"`));
  assert.ok(RUNTIME_SOURCE.includes(`META_ADS_TOKEN_KEY = "${META_ADS_TOKEN_KEY}"`));
});

test("reads are reads, and anything else is a change", () => {
  for (const name of ["ads_get_ad_accounts", "ads_insights_get", "ads_library_search", "ads_account_get_activity_logs"]) {
    assert.equal(isMetaAdsReadTool(name), true, name);
  }
  for (const name of [
    "ads_create_campaign",
    "ads_update_entity",
    "ads_activate_entity",
    "ads_boost_ig_post",
    "ads_get_or_create_audience",
    "ads_library_search_and_boost",
    "ads_brand_new_thing",
  ]) {
    assert.equal(isMetaAdsReadTool(name), false, name);
  }
  assert.equal(isMetaAdsReadTool("ads_brand_new_report", { readOnlyHint: true }), true);
  assert.equal(isMetaAdsReadTool("ads_get_ad_accounts", { readOnlyHint: false }), false);
});

test("access comes from the token's scopes, or from the tools when Meta gives no scopes", () => {
  assert.equal(metaAdsAccessFrom({ scopes: ["ads_read", "ads_mcp_management"], changeToolCount: 9 }), "read");
  assert.equal(metaAdsAccessFrom({ scopes: ["ads_management", "ads_mcp_management"], changeToolCount: 0 }), "manage");
  assert.equal(metaAdsAccessFrom({ scopes: null, changeToolCount: 0 }), "read");
  assert.equal(metaAdsAccessFrom({ scopes: null, changeToolCount: 3 }), "manage");
});

// --- the token's details ---------------------------------------------------------

test("debug_token is read leniently: what it doesn't say is unknown", () => {
  assert.deepEqual(parseMetaAdsTokenDetails({ data: { expires_at: 0, scopes: ["ads_read", 7, "ads_mcp_management"] } }), {
    expiresAt: 0,
    scopes: ["ads_read", "ads_mcp_management"],
  });
  assert.deepEqual(parseMetaAdsTokenDetails({ data: { expires_at: 1798761600.9 } }), { expiresAt: 1798761600, scopes: null });
  for (const body of [null, {}, { error: { message: "no" } }, { data: "x" }, { data: { expires_at: "soon", scopes: [] } }]) {
    assert.deepEqual(parseMetaAdsTokenDetails(body), { expiresAt: null, scopes: null });
  }
});

test("the stamp on the stored secret carries what the card shows, and round-trips", () => {
  const user = "7f1c0a52-1111-4222-8333-444455556666";
  for (const info of [
    { access: "manage" as const, expiresAt: 0, toolCount: 97 },
    { access: "read" as const, expiresAt: 1798761600, toolCount: 41 },
    { access: "read" as const, expiresAt: null, toolCount: 3 },
  ]) {
    assert.deepEqual(metaAdsInfoFromSource(metaAdsSourceStamp(user, info)), info);
  }
  assert.equal(metaAdsSourceStamp(user, { access: "manage", expiresAt: 0, toolCount: 97 }), `meta-ads-lane:${user}:manage:0:97`);
  for (const other of [null, undefined, "", "facebook-lane:u:1", "meta-ads-lane:u:write:0:1", "meta-ads-lane:u:read:x:1"]) {
    assert.equal(metaAdsInfoFromSource(other), null, String(other));
  }
});

test("a token has expired only when Meta gave a time and it has passed", () => {
  const now = Date.UTC(2026, 11, 9);
  assert.equal(metaAdsTokenExpired(Math.floor(now / 1000) - 60, now), true);
  assert.equal(metaAdsTokenExpired(Math.floor(now / 1000) + 60, now), false);
  assert.equal(metaAdsTokenExpired(0, now), false, "0 is Meta's never");
  assert.equal(metaAdsTokenExpired(null, now), false, "unknown is not expired");
});

// --- what the connect result says ---------------------------------------------------

test("the server's answer becomes the connect result", () => {
  assert.deepEqual(
    judgeMetaAdsAnswer({
      kind: "tools",
      names: ["ads_get_ad_accounts", "ads_insights_get", "ads_update_entity", "ads_new_report"],
      annotations: { ads_new_report: { readOnlyHint: true } },
    }),
    { ok: true, toolCount: 4, changeToolCount: 1 },
  );
  assert.deepEqual(judgeMetaAdsAnswer({ kind: "refused", status: 401, detail: "" }), {
    ok: false,
    status: 422,
    error: META_ADS_REFUSED,
  });
  assert.deepEqual(judgeMetaAdsAnswer({ kind: "tools", names: [], annotations: {} }), {
    ok: false,
    status: 422,
    error: META_ADS_NO_TOOLS,
  });
  const down = judgeMetaAdsAnswer({ kind: "unreachable", detail: "HTTP 503" });
  assert.equal(down.ok, false);
  if (!down.ok) {
    assert.equal(down.status, 502, "an outage is not the person's token being wrong");
    assert.match(down.error, /HTTP 503/);
  }
});

// --- asking Meta's server ---------------------------------------------------------

type Sent = { url: string; headers: Record<string, string>; body: { id?: number; method: string; params?: Record<string, unknown> } };

/** Meta's ads server, as far as the connect check goes. `answer` gets each JSON-RPC call in order. */
function fakeMeta(answer: (sent: Sent, index: number) => Response): { fetch: FetchLike; sent: Sent[] } {
  const sent: Sent[] = [];
  const fetch: FetchLike = async (url, init) => {
    const call: Sent = {
      url: String(url),
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: JSON.parse(String(init?.body ?? "{}")),
    };
    sent.push(call);
    return answer(call, sent.length - 1);
  };
  return { fetch, sent };
}

function json(id: number | undefined, result: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify({ jsonrpc: "2.0", id, result }), {
    status: 200,
    headers: { "content-type": "application/json", ...headers },
  });
}

function sse(id: number | undefined, result: unknown): Response {
  const lines = [": keep-alive", "event: message", `data: ${JSON.stringify({ jsonrpc: "2.0", id, result })}`, "", ""];
  return new Response(lines.join("\n"), { status: 200, headers: { "content-type": "text/event-stream" } });
}

test("the check is the handshake an agent's turn makes, then the tool list", async () => {
  const meta = fakeMeta((sent) => {
    if (sent.body.method === "initialize") {
      return json(sent.body.id, { protocolVersion: "2025-06-18", capabilities: {} }, { "mcp-session-id": "sess-1" });
    }
    if (sent.body.method === "notifications/initialized") return new Response(null, { status: 202 });
    if (!sent.body.params?.cursor) {
      return json(sent.body.id, {
        tools: [{ name: "ads_get_ad_accounts", annotations: { readOnlyHint: true } }, { name: "ads_update_entity" }],
        nextCursor: "page-2",
      });
    }
    return json(sent.body.id, { tools: [{ name: "ads_insights_get" }, { nope: true }] });
  });

  const answer = await askMetaAdsServer(TOKEN, meta.fetch);
  assert.deepEqual(answer, {
    kind: "tools",
    names: ["ads_get_ad_accounts", "ads_update_entity", "ads_insights_get"],
    annotations: { ads_get_ad_accounts: { readOnlyHint: true }, ads_update_entity: null, ads_insights_get: null },
  });

  assert.deepEqual(meta.sent.map((call) => call.body.method), ["initialize", "notifications/initialized", "tools/list", "tools/list"]);
  for (const call of meta.sent) {
    assert.equal(call.url, META_ADS_MCP_URL);
    assert.equal(call.headers.authorization, `Bearer ${TOKEN}`, "the token goes in the header, never the address");
  }
  assert.equal(meta.sent[0]!.headers["mcp-session-id"], undefined);
  assert.equal(meta.sent[2]!.headers["mcp-session-id"], "sess-1");
  assert.equal(meta.sent[2]!.headers["mcp-protocol-version"], "2025-06-18", "the version the server chose");
  assert.equal(meta.sent[1]!.body.id, undefined, "a notification carries no id");
  assert.deepEqual(meta.sent[3]!.body.params, { cursor: "page-2" });
});

test("an answer that arrives as an event stream is read the same", async () => {
  const meta = fakeMeta((sent) => {
    if (sent.body.method === "initialize") return sse(sent.body.id, { protocolVersion: "2025-03-26" });
    if (sent.body.method === "notifications/initialized") return new Response(null, { status: 202 });
    return sse(sent.body.id, { tools: [{ name: "ads_get_ad_accounts" }] });
  });
  assert.deepEqual(await askMetaAdsServer(TOKEN, meta.fetch), {
    kind: "tools",
    names: ["ads_get_ad_accounts"],
    annotations: { ads_get_ad_accounts: null },
  });
});

test("401 and 403 are Meta refusing the token, at either step", async () => {
  const atOnce = fakeMeta(() => new Response('{"error":"invalid_token"}', { status: 401 }));
  assert.deepEqual(await askMetaAdsServer(TOKEN, atOnce.fetch), {
    kind: "refused",
    status: 401,
    detail: '{"error":"invalid_token"}',
  });
  assert.equal(atOnce.sent.length, 1, "nothing more is sent after a refusal");

  const atList = fakeMeta((sent) => {
    if (sent.body.method === "initialize") return json(sent.body.id, { protocolVersion: "2025-03-26" });
    if (sent.body.method === "notifications/initialized") return new Response(null, { status: 202 });
    return new Response("forbidden", { status: 403 });
  });
  const answer = await askMetaAdsServer(TOKEN, atList.fetch);
  assert.equal(answer.kind, "refused");
});

test("anything else that goes wrong is Meta being unreachable, not the token", async () => {
  const down = fakeMeta(() => new Response("bad gateway", { status: 502 }));
  assert.deepEqual(await askMetaAdsServer(TOKEN, down.fetch), { kind: "unreachable", detail: "HTTP 502" });

  const garbled = fakeMeta(() => new Response("<html>", { status: 200, headers: { "content-type": "text/html" } }));
  assert.deepEqual(await askMetaAdsServer(TOKEN, garbled.fetch), { kind: "unreachable", detail: "HTTP 200" });

  const offline: FetchLike = async () => {
    throw new Error("getaddrinfo ENOTFOUND mcp.facebook.com");
  };
  assert.deepEqual(await askMetaAdsServer(TOKEN, offline), {
    kind: "unreachable",
    detail: "getaddrinfo ENOTFOUND mcp.facebook.com",
  });
});

test("the token's details are best effort", async () => {
  const ok: FetchLike = async (url) => {
    const asked = new URL(String(url));
    assert.equal(asked.origin + asked.pathname, "https://graph.facebook.com/v27.0/debug_token");
    assert.equal(asked.searchParams.get("input_token"), TOKEN);
    return new Response(JSON.stringify({ data: { expires_at: 0, scopes: ["ads_management", "ads_mcp_management"] } }));
  };
  assert.deepEqual(await fetchMetaAdsTokenDetails(TOKEN, ok), {
    expiresAt: 0,
    scopes: ["ads_management", "ads_mcp_management"],
  });

  const refused: FetchLike = async () => new Response('{"error":{}}', { status: 400 });
  assert.deepEqual(await fetchMetaAdsTokenDetails(TOKEN, refused), { expiresAt: null, scopes: null });
  const offline: FetchLike = async () => {
    throw new Error("offline");
  };
  assert.deepEqual(await fetchMetaAdsTokenDetails(TOKEN, offline), { expiresAt: null, scopes: null });
});
