import assert from "node:assert/strict";
import { test } from "node:test";

import { InMemoryOAuthStorage } from "@mastra/mcp";

import { buildMcpOAuthProvider } from "./oauth-provider";
import { authForSignIn, McpSignInBusyError, refreshMcpTokens } from "./token-refresh";

/**
 * A renewal the authorization server could not answer must not read as a
 * sign-in that ended (freee's shared token rate limit, 2026-12-03). Through
 * the SDK's real `auth()`, with a fake network standing in for the MCP
 * server's metadata and its authorization server.
 */

const SERVER_URL = "https://mcp.example.test/mcp";
const CALLBACK = "https://app.example.test/api/mcp/oauth/callback";
const AS = "https://auth.example.test";

type TokenAnswer = () => Response | Promise<Response>;

const json = (value: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json", ...headers } });

const rateLimited: TokenAnswer = () =>
  json(
    { error: "too_many_requests", error_description: "You have exceeded the rate limit for token requests" },
    429,
    { "ratelimit-reset": "394" },
  );
const renewed: TokenAnswer = () =>
  json({ access_token: "at-new", token_type: "bearer", expires_in: 3600, refresh_token: "rt-new" });

/** The token endpoint gives `answers` in order, repeating the last one. */
function fakeNetwork(answers: TokenAnswer[]) {
  const calls = { token: 0, authorize: 0 };
  const fetchFn = async (input: string | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    if (url.pathname.startsWith("/.well-known/oauth-protected-resource")) {
      return json({ resource: SERVER_URL, authorization_servers: [AS] });
    }
    if (url.pathname === "/.well-known/oauth-authorization-server") {
      return json({
        issuer: AS,
        authorization_endpoint: `${AS}/authorize`,
        token_endpoint: `${AS}/token`,
        registration_endpoint: `${AS}/register`,
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code", "refresh_token"],
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["none"],
      });
    }
    if (url.pathname === "/token") {
      assert.equal(new URLSearchParams(String(init?.body)).get("grant_type"), "refresh_token");
      const answer = answers[Math.min(calls.token, answers.length - 1)];
      calls.token += 1;
      return answer();
    }
    return new Response("not found", { status: 404 });
  };
  return { calls, fetchFn };
}

/** A connected row: a public client registered by DCR, and tokens with a refresh token. */
function connectedRow(tokens: Record<string, unknown> = { refresh_token: "rt-old" }) {
  const storage = new InMemoryOAuthStorage();
  storage.set(
    "client_info",
    JSON.stringify({ client_id: "client-1", redirect_uris: [CALLBACK], token_endpoint_auth_method: "none" }),
  );
  storage.set("tokens", JSON.stringify({ access_token: "at-old", token_type: "bearer", expires_in: 3600, ...tokens }));
  return storage;
}

const storedTokens = (storage: InMemoryOAuthStorage) => {
  const raw = storage.get("tokens");
  return raw ? (JSON.parse(raw) as { access_token?: string; refresh_token?: string }) : undefined;
};

/** The renewal leg's provider: a redirect has nobody to go to, so it throws. */
const renewalProvider = (storage: InMemoryOAuthStorage) =>
  buildMcpOAuthProvider({
    storage,
    redirectUrl: CALLBACK,
    onRedirect: () => {
      throw new Error("reauthorization required");
    },
  });

const noWait = async () => {};

test("a rate-limited renewal is busy, not a reconnect, and keeps the refresh token", async () => {
  const net = fakeNetwork([rateLimited]);
  const storage = connectedRow();

  const outcome = await refreshMcpTokens(
    await renewalProvider(storage),
    { serverUrl: SERVER_URL },
    { fetchFn: net.fetchFn, wait: noWait },
  );

  // freee names a 394 s wait; ours is capped, because the next request may reach a server with room.
  assert.deepEqual(outcome, { kind: "busy", status: 429, retryAfterMs: 60_000 });
  assert.equal(net.calls.token, 2, "one renewal and one more try");
  assert.equal(storedTokens(storage)?.refresh_token, "rt-old");
});

test("the second try renews when the first was rate-limited", async () => {
  const net = fakeNetwork([rateLimited, renewed]);
  const storage = connectedRow();
  let waited = 0;

  const outcome = await refreshMcpTokens(
    await renewalProvider(storage),
    { serverUrl: SERVER_URL },
    { fetchFn: net.fetchFn, wait: async (ms) => void (waited += ms) },
  );

  assert.deepEqual(outcome, { kind: "refreshed" });
  assert.ok(waited > 0, "it waits before trying again");
  assert.equal(storedTokens(storage)?.access_token, "at-new");
  assert.equal(storedTokens(storage)?.refresh_token, "rt-new");
});

test("a 5xx from the token endpoint is busy: the SDK would ask for a new consent", async () => {
  const net = fakeNetwork([() => json({ error: "server_error" }, 503)]);
  const storage = connectedRow();

  const outcome = await refreshMcpTokens(
    await renewalProvider(storage),
    { serverUrl: SERVER_URL },
    { fetchFn: net.fetchFn, wait: noWait },
  );

  assert.equal(outcome.kind, "busy");
  assert.equal(outcome.kind === "busy" && outcome.status, 503);
  assert.equal(storedTokens(storage)?.refresh_token, "rt-old");
});

test("a token endpoint that does not answer is busy", async () => {
  const net = fakeNetwork([
    () => {
      throw new TypeError("fetch failed");
    },
  ]);
  const storage = connectedRow();

  const outcome = await refreshMcpTokens(
    await renewalProvider(storage),
    { serverUrl: SERVER_URL },
    { fetchFn: net.fetchFn, wait: noWait },
  );

  assert.equal(outcome.kind, "busy");
  assert.equal(outcome.kind === "busy" && outcome.status, null);
  assert.equal(storedTokens(storage)?.refresh_token, "rt-old");
});

test("a refused grant is a reconnect, with no second try", async () => {
  const net = fakeNetwork([() => json({ error: "invalid_grant", error_description: "Invalid refresh token" }, 400)]);
  const storage = connectedRow();

  const outcome = await refreshMcpTokens(
    await renewalProvider(storage),
    { serverUrl: SERVER_URL },
    { fetchFn: net.fetchFn, wait: noWait },
  );

  assert.equal(outcome.kind, "reconnect");
  assert.equal(net.calls.token, 1);
});

test("with no refresh token there is nothing to renew: a reconnect, and the token endpoint is not asked", async () => {
  const net = fakeNetwork([renewed]);
  const storage = connectedRow({ refresh_token: undefined });

  const outcome = await refreshMcpTokens(
    await renewalProvider(storage),
    { serverUrl: SERVER_URL },
    { fetchFn: net.fetchFn, wait: noWait },
  );

  assert.deepEqual(outcome, { kind: "reconnect", reason: "reauthorization required" });
  assert.equal(net.calls.token, 0);
});

test("starting a sign-in while rate-limited tries once more, then says to wait", async () => {
  const signInProvider = (storage: InMemoryOAuthStorage) => buildMcpOAuthProvider({ storage, redirectUrl: CALLBACK });

  const recovering = fakeNetwork([rateLimited, renewed]);
  assert.equal(
    await authForSignIn(
      await signInProvider(connectedRow()),
      { serverUrl: SERVER_URL },
      { fetchFn: recovering.fetchFn, wait: noWait },
    ),
    "AUTHORIZED",
  );

  const busy = fakeNetwork([rateLimited]);
  const storage = connectedRow();
  await assert.rejects(
    authForSignIn(await signInProvider(storage), { serverUrl: SERVER_URL }, { fetchFn: busy.fetchFn, wait: noWait }),
    McpSignInBusyError,
  );
  assert.equal(busy.calls.token, 2);
  assert.equal(storedTokens(storage)?.refresh_token, "rt-old");
});
