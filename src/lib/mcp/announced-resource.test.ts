import assert from "node:assert/strict";
import { test } from "node:test";

import { InMemoryOAuthStorage } from "@mastra/mcp";
import { auth } from "@modelcontextprotocol/sdk/client/auth.js";

import { announcedResourceValidator } from "./announced-resource";
import { buildMcpOAuthProvider } from "./oauth-provider";

/**
 * DataForSEO's metadata naming its proxy host (2026-12-08), end to end through
 * the SDK's real `auth()`: the fake network below answers like their server
 * and authorization server did that day, and records the `resource` each
 * request carried.
 */

const SERVER_URL = "https://mcp.dataforseo.com/v3/mcp";
const PROXY = "https://mcp-proxy.dataforseo.com";
const BEFORE = "https://mcp.dataforseo.com";
const AS = "https://data.dataforseo.com";
const CALLBACK = "https://app.example.test/api/mcp/oauth/callback";

function fakeDataForSeo(announced: string) {
  const sent: { url: string; resource: string | null }[] = [];
  const json = (value: unknown, status = 200) =>
    new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });

  const fetchFn = async (input: string | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const body = init?.body ? new URLSearchParams(String(init.body)) : null;
    sent.push({ url: url.href, resource: body?.get("resource") ?? null });

    // Like theirs: only the root metadata document exists.
    if (url.origin === new URL(SERVER_URL).origin && url.pathname === "/.well-known/oauth-protected-resource") {
      return json({ resource: announced, authorization_servers: [AS], bearer_methods_supported: ["header"] });
    }
    if (url.origin === AS && url.pathname === "/.well-known/oauth-authorization-server") {
      return json({
        issuer: AS,
        authorization_endpoint: `${AS}/oauth/authorize`,
        token_endpoint: `${AS}/oauth/token`,
        registration_endpoint: `${AS}/oauth/clients/register`,
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code", "refresh_token"],
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["none"],
      });
    }
    if (url.origin === AS && url.pathname === "/oauth/clients/register") {
      return json({ client_id: "dfs-client", redirect_uris: [CALLBACK], token_endpoint_auth_method: "none" }, 201);
    }
    if (url.origin === AS && url.pathname === "/oauth/token") {
      return json({ access_token: "at", token_type: "Bearer", expires_in: 3600, refresh_token: "rt" });
    }
    return new Response("not found", { status: 404 });
  };

  const toAuthServer = () => sent.filter((s) => new URL(s.url).origin === AS && !s.url.includes("/.well-known/"));
  return { fetchFn, sent, toAuthServer };
}

async function signIn(announced: string, serverUrl: string | undefined) {
  const net = fakeDataForSeo(announced);
  const storage = new InMemoryOAuthStorage();
  let consentUrl: URL | null = null;
  const provider = await buildMcpOAuthProvider({
    storage,
    redirectUrl: CALLBACK,
    serverUrl,
    onRedirect: (url) => {
      consentUrl = url;
    },
  });
  const result = await auth(provider, { serverUrl: SERVER_URL, fetchFn: net.fetchFn }).catch((err: unknown) => err);
  return { net, storage, provider, result, consentUrl: consentUrl as URL | null };
}

test("DataForSEO naming its proxy host signs in, exchanges and renews with the address that worked before", async () => {
  const start = await signIn(PROXY, SERVER_URL);
  assert.equal(start.result, "REDIRECT");
  assert.equal(start.consentUrl?.origin, AS);
  // Verbatim: no "/" appended, so an exact-match authorization server sees what it saw on 12/04.
  assert.equal(start.consentUrl?.searchParams.get("resource"), BEFORE);

  const callback = await buildMcpOAuthProvider({ storage: start.storage, redirectUrl: CALLBACK, serverUrl: SERVER_URL });
  assert.equal(
    await auth(callback, { serverUrl: SERVER_URL, authorizationCode: "code", fetchFn: start.net.fetchFn }),
    "AUTHORIZED",
  );
  const exchange = start.net.toAuthServer().filter((s) => s.url.endsWith("/oauth/token"));
  assert.deepEqual(
    exchange.map((s) => s.resource),
    [BEFORE],
  );

  // Renewal: stored tokens with a refresh token, no code, no consent.
  const renew = await buildMcpOAuthProvider({
    storage: start.storage,
    redirectUrl: CALLBACK,
    serverUrl: SERVER_URL,
    onRedirect: () => {
      throw new Error("a renewal must not need consent");
    },
  });
  assert.equal(await auth(renew, { serverUrl: SERVER_URL, fetchFn: start.net.fetchFn }), "AUTHORIZED");
  const tokenRequests = start.net.toAuthServer().filter((s) => s.url.endsWith("/oauth/token"));
  assert.equal(tokenRequests.length, 2);
  assert.equal(tokenRequests[1].resource, BEFORE);
});

test("without the server's address the proxy host is refused as before, before anything reaches the authorization server", async () => {
  const { result, net } = await signIn(PROXY, undefined);
  assert.ok(result instanceof Error);
  assert.match(result.message, /Protected resource https:\/\/mcp-proxy\.dataforseo\.com does not match expected/);
  assert.equal(net.toAuthServer().length, 0);
});

test("a DataForSEO server naming any other host is still refused", async () => {
  for (const announced of ["https://evil.example.test", "https://mcp-proxy.dataforseo.com.evil.test", "https://dataforseo.com"]) {
    const { result, net } = await signIn(announced, SERVER_URL);
    assert.ok(result instanceof Error, announced);
    assert.match(result.message, /does not match expected/, announced);
    assert.equal(net.toAuthServer().length, 0, announced);
  }
});

test("once DataForSEO names its own address again, that address goes out unchanged", async () => {
  for (const announced of [BEFORE, SERVER_URL]) {
    const { result, consentUrl } = await signIn(announced, SERVER_URL);
    assert.equal(result, "REDIRECT", announced);
    assert.equal(consentUrl?.searchParams.get("resource"), announced);
  }
});

test("every other server gets no hook, so the SDK's own check and verbatim resource stay in charge", async () => {
  for (const serverUrl of [undefined, "https://mcp.example.test/mcp", "https://mcp-proxy.dataforseo.com/v3/mcp", "not a url"]) {
    assert.equal(announcedResourceValidator(serverUrl), undefined, String(serverUrl));
    const provider = await buildMcpOAuthProvider({ storage: new InMemoryOAuthStorage(), redirectUrl: CALLBACK, serverUrl });
    assert.equal((provider as { validateResourceURL?: unknown }).validateResourceURL, undefined, String(serverUrl));
  }
});

test("no metadata means no resource, as without the hook", async () => {
  const validate = announcedResourceValidator(SERVER_URL);
  assert.ok(validate);
  assert.equal(await validate(new URL(SERVER_URL), undefined), undefined);
});
