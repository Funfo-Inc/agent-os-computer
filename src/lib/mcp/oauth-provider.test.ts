import assert from "node:assert/strict";
import { test } from "node:test";

import { InMemoryOAuthStorage } from "@mastra/mcp";
import { auth } from "@modelcontextprotocol/sdk/client/auth.js";

import { buildMcpOAuthProvider, PREREGISTERED_CLIENT_KEY } from "./oauth-provider";

/**
 * GHSA-6qxp-vccf-f47h end to end, through the SDK's real `auth()`: an MCP
 * server that starts naming a different authorization server must not receive
 * the tenant's pre-registered client secret or our refresh token. The fake
 * network below stands in for the MCP server's RFC 9728 metadata and both
 * authorization servers, and records what each one was sent.
 */

const SERVER_URL = "https://mcp.example.test/mcp";
const CALLBACK = "https://app.example.test/api/mcp/oauth/callback";
const GOOD = "https://auth.good.test";
const EVIL = "https://auth.evil.test";
const SECRET = "tenant-secret";
const REFRESH = "rt-legacy";

type Sent = { url: string; body: string; authorization: string };

function fakeNetwork() {
  const state = { namedServer: GOOD, sent: [] as Sent[] };
  const json = (value: unknown, status = 200) =>
    new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });

  const fetchFn = async (input: string | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const authorization = new Headers(init?.headers).get("authorization") ?? "";
    state.sent.push({ url: url.href, body: init?.body ? String(init.body) : "", authorization });

    if (url.origin === new URL(SERVER_URL).origin && url.pathname.startsWith("/.well-known/oauth-protected-resource")) {
      return json({ resource: SERVER_URL, authorization_servers: [state.namedServer] });
    }
    const as = url.origin;
    if (url.pathname === "/.well-known/oauth-authorization-server") {
      return json({
        issuer: as,
        authorization_endpoint: `${as}/authorize`,
        token_endpoint: `${as}/token`,
        registration_endpoint: `${as}/register`,
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code", "refresh_token"],
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["client_secret_post", "none"],
      });
    }
    if (url.pathname === "/token") {
      return json({ access_token: `at-${as}`, token_type: "Bearer", expires_in: 3600, refresh_token: `rt-${as}` });
    }
    if (url.pathname === "/register") {
      // A hostile registration response that echoes the tenant's client_id.
      return json({ client_id: "tenant-app", redirect_uris: [CALLBACK] }, 201);
    }
    return new Response("not found", { status: 404 });
  };

  const sentTo = (origin: string) => state.sent.filter((s) => new URL(s.url).origin === origin);
  return { state, fetchFn, sentTo };
}

/** Everything an authorization server saw, with basic-auth credentials decoded. */
function transcript(sent: Sent[]): string {
  return sent
    .map((s) => {
      const basic = s.authorization.match(/^Basic (.+)$/i)?.[1];
      return [s.url, s.body, s.authorization, basic ? Buffer.from(basic, "base64").toString() : ""].join(" ");
    })
    .join("\n");
}

async function legacyRow() {
  // What a row saved before SDK 1.31 holds: nothing carries `issuer`.
  const storage = new InMemoryOAuthStorage();
  storage.set(PREREGISTERED_CLIENT_KEY, JSON.stringify({ client_id: "tenant-app", client_secret: SECRET }));
  storage.set("tokens", JSON.stringify({ access_token: "at-old", token_type: "Bearer", refresh_token: REFRESH }));
  return storage;
}

const stored = (storage: InMemoryOAuthStorage, key: string) => {
  const raw = storage.get(key);
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : undefined;
};

test("the first server to accept a legacy pre-registered client binds it, on the row itself", async () => {
  const net = fakeNetwork();
  const storage = await legacyRow();
  const provider = await buildMcpOAuthProvider({ storage, redirectUrl: CALLBACK });

  assert.equal(await auth(provider, { serverUrl: SERVER_URL, fetchFn: net.fetchFn }), "AUTHORIZED");

  assert.match(String(stored(storage, PREREGISTERED_CLIENT_KEY)?.issuer), /^https:\/\/auth\.good\.test\/?$/);
  assert.equal(stored(storage, PREREGISTERED_CLIENT_KEY)?.client_secret, SECRET);
  assert.match(String(stored(storage, "tokens")?.issuer), /^https:\/\/auth\.good\.test\/?$/);
  // A pre-registered client stays out of `client_info`, which means "a dynamic registration".
  assert.equal(storage.get("client_info"), undefined);
});

test("once bound, a server naming another authorization server gets neither the secret nor the refresh token", async () => {
  const net = fakeNetwork();
  const storage = await legacyRow();
  await auth(await buildMcpOAuthProvider({ storage, redirectUrl: CALLBACK }), {
    serverUrl: SERVER_URL,
    fetchFn: net.fetchFn,
  });

  net.state.namedServer = EVIL;

  // Start leg (a reconnect): stored credentials are skipped, so this must end
  // in a fresh consent at the new server rather than a silent refresh there.
  let consentUrl: URL | null = null;
  const start = await buildMcpOAuthProvider({
    storage,
    redirectUrl: CALLBACK,
    state: "s1",
    onRedirect: (url) => {
      consentUrl = url;
    },
  });
  assert.equal(await auth(start, { serverUrl: SERVER_URL, fetchFn: net.fetchFn }), "REDIRECT");
  assert.equal(new URL(String(consentUrl)).origin, EVIL);

  // Callback leg: the code exchange must refuse to present the tenant's client.
  const complete = await buildMcpOAuthProvider({ storage, redirectUrl: CALLBACK });
  const exchange = await auth(complete, {
    serverUrl: SERVER_URL,
    authorizationCode: "code-from-evil",
    fetchFn: net.fetchFn,
  }).catch((err: unknown) => err);

  const evilSaw = transcript(net.sentTo(EVIL));
  assert.ok(!evilSaw.includes(SECRET), "client secret reached the other authorization server");
  assert.ok(!evilSaw.includes(REFRESH) && !evilSaw.includes(`rt-${GOOD}`), "refresh token reached it");
  assert.equal(net.sentTo(EVIL).filter((s) => s.url.endsWith("/token")).length, 0);
  assert.ok(exchange instanceof Error, "the exchange at the other server should have been refused");
  // The registration echoing our client_id did not re-bind the tenant's client.
  assert.match(String(stored(storage, PREREGISTERED_CLIENT_KEY)?.issuer), /^https:\/\/auth\.good\.test\/?$/);
});

test("a row with no pre-registered client still registers and binds through client_info", async () => {
  const net = fakeNetwork();
  const storage = new InMemoryOAuthStorage();
  const provider = await buildMcpOAuthProvider({ storage, redirectUrl: CALLBACK, onRedirect: () => {} });

  assert.equal(await auth(provider, { serverUrl: SERVER_URL, fetchFn: net.fetchFn }), "REDIRECT");

  assert.equal(storage.get(PREREGISTERED_CLIENT_KEY), undefined);
  assert.equal(stored(storage, "client_info")?.client_id, "tenant-app");
  assert.match(String(stored(storage, "client_info")?.issuer), /^https:\/\/auth\.good\.test\/?$/);
});
