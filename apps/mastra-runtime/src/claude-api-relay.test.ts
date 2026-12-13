// The relay that runs Claude Code on the Keychain's Anthropic key
// (claude-api-relay.ts), against a stand-in for Anthropic.
import assert from "node:assert/strict";
import { createServer, request as httpRequest, type IncomingHttpHeaders, type Server } from "node:http";
import { after, before, beforeEach, describe, it } from "node:test";

import { serve } from "@hono/node-server";
import { Hono } from "hono";

import {
  CLAUDE_API_RELAY_TOKEN_RE,
  CLAUDE_API_RELAY_TOKEN_TTL_MS,
  claudeApiKeyFor,
  claudeApiRelayHandler,
  claudeApiRelayRoute,
  claudeApiRelayAgent,
  claudeApiRelayToken,
  claudeApiRelayUrl,
  startClaudeApiRelay,
  type ClaudeApiKeyVerdict,
  type ClaudeApiRelay,
} from "./claude-api-relay.js";
import { setActiveSharedKeyPolicy } from "./shared-key-policy.js";

const SECRET = "gateway-secret-now";
const PREVIOUS = "gateway-secret-before";

describe("relay keys", () => {
  it("name the agent they were made for, under the current or the previous secret", () => {
    const token = claudeApiRelayToken(SECRET, "cody");
    assert.match(token, CLAUDE_API_RELAY_TOKEN_RE);
    assert.equal(claudeApiRelayAgent([SECRET, PREVIOUS], token), "cody");
    assert.equal(claudeApiRelayAgent([SECRET, PREVIOUS], claudeApiRelayToken(PREVIOUS, "cody")), "cody");
    assert.equal(claudeApiRelayAgent([SECRET, null], claudeApiRelayToken(PREVIOUS, "cody")), null);
  });

  it("run out after their time", () => {
    const now = Date.UTC(2026, 11, 4, 12);
    const token = claudeApiRelayToken(SECRET, "cody", now);
    assert.equal(claudeApiRelayAgent([SECRET], token, now + CLAUDE_API_RELAY_TOKEN_TTL_MS - 1_000), "cody");
    assert.equal(claudeApiRelayAgent([SECRET], token, now + CLAUDE_API_RELAY_TOKEN_TTL_MS), null);
    // A later end time written over the signed one is a different key.
    const [prefix, slug, expiresAt, signature] = token.split(".");
    const later = String(Number(expiresAt) + 86_400);
    assert.equal(claudeApiRelayAgent([SECRET], `${prefix}.${slug}.${later}.${signature}`, now), null);
  });

  it("refuse a key that was changed, made elsewhere or malformed", () => {
    const token = claudeApiRelayToken(SECRET, "cody");
    const [prefix, , expiresAt, signature] = token.split(".");
    assert.equal(claudeApiRelayAgent([SECRET], `${prefix}.ada.${expiresAt}.${signature}`), null);
    assert.equal(claudeApiRelayAgent([SECRET], `${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`), null);
    assert.equal(claudeApiRelayAgent([SECRET], claudeApiRelayToken("another-computer", "cody")), null);
    assert.equal(claudeApiRelayAgent([SECRET], "sk-ant-api03-real-looking"), null);
    assert.equal(claudeApiRelayAgent([SECRET], `other.cody.${expiresAt}.${signature}`), null);
    assert.equal(claudeApiRelayAgent([SECRET], `${prefix}.../x.${expiresAt}.${signature}`), null);
    assert.equal(claudeApiRelayAgent([SECRET], `${prefix}.cody.${signature}`), null);
    assert.equal(claudeApiRelayAgent([SECRET], ""), null);
  });
});

describe("claudeApiKeyFor", () => {
  beforeEach(() => setActiveSharedKeyPolicy({ keys: {} }));
  after(() => setActiveSharedKeyPolicy({ keys: {} }));

  it("gives the Keychain key to an agent the Keychain lets use it", () => {
    assert.deepEqual(claudeApiKeyFor("cody", { ANTHROPIC_API_KEY: " sk-ant-real " }), { ok: true, key: "sk-ant-real" });
  });

  it("says when there is no key, and when the agent is not approved", () => {
    const none = claudeApiKeyFor("cody", {});
    assert.equal(none.ok, false);
    assert.equal(!none.ok && none.reason, "no_key");

    setActiveSharedKeyPolicy({ keys: { anthropic: { who: "approval", access: { ada: "approved" } } } });
    const held = claudeApiKeyFor("cody", { ANTHROPIC_API_KEY: "sk-ant-real" });
    assert.equal(!held.ok && held.reason, "not_approved");
    assert.match(!held.ok ? held.message : "", /Settings → Keychain/);
    assert.equal(claudeApiKeyFor("ada", { ANTHROPIC_API_KEY: "sk-ant-real" }).ok, true);
  });

  it("refuses what is not an Anthropic API key, and says what one looks like", () => {
    for (const value of ["ファンフォ株式会社｜ab 天增转化方案", "sk-ant-api03-abc def", "sk-ant-api03-abc\nsk-ant-api03-def", "my-anthropic-key"]) {
      const verdict = claudeApiKeyFor("cody", { ANTHROPIC_API_KEY: value });
      assert.equal(!verdict.ok && verdict.reason, "invalid_key", JSON.stringify(value));
      assert.match(!verdict.ok ? verdict.message : "", /start with sk-ant-/);
    }
    assert.deepEqual(claudeApiKeyFor("cody", { ANTHROPIC_API_KEY: "sk-ant-api03-Ab_9-z" }), { ok: true, key: "sk-ant-api03-Ab_9-z" });
    // An agent the Keychain holds the key back from hears that first.
    setActiveSharedKeyPolicy({ keys: { anthropic: { who: "approval", access: {} } } });
    assert.equal((claudeApiKeyFor("cody", { ANTHROPIC_API_KEY: "not a key" }) as { reason?: string }).reason, "not_approved");
  });
});

type Seen = { method: string; url: string; headers: IncomingHttpHeaders; body: string };

describe("the relay", () => {
  let anthropic: Server;
  let upstream = "";
  let seen: Seen[] = [];
  let relay: ClaudeApiRelay;
  let verdict: ClaudeApiKeyVerdict = { ok: true, key: "sk-ant-real" };

  before(async () => {
    anthropic = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        seen.push({ method: req.method ?? "", url: req.url ?? "", headers: req.headers, body: Buffer.concat(chunks).toString() });
        if (req.url?.startsWith("/v1/messages?")) {
          res.writeHead(200, { "content-type": "text/event-stream", "request-id": "req_1" });
          res.write("event: message_start\ndata: {}\n\n");
          setTimeout(() => res.end("event: message_stop\ndata: {}\n\n"), 20);
          return;
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ input_tokens: 7 }));
      });
    });
    await new Promise<void>((resolve) => anthropic.listen(0, "127.0.0.1", resolve));
    upstream = `http://127.0.0.1:${(anthropic.address() as { port: number }).port}`;
    relay = await startClaudeApiRelay({ secrets: () => [SECRET, PREVIOUS], keyFor: () => verdict, upstream });
  });

  after(async () => {
    await relay.close();
    await new Promise<void>((resolve) => anthropic.close(() => resolve()));
  });

  beforeEach(() => {
    seen = [];
    verdict = { ok: true, key: "sk-ant-real" };
  });

  const ask = (path: string, init: RequestInit = {}) =>
    fetch(`${relay.url}${path}`, {
      method: "POST",
      ...init,
      headers: { "content-type": "application/json", "x-api-key": claudeApiRelayToken(SECRET, "cody"), ...init.headers },
    });

  it("listens on the loopback address and says where", () => {
    assert.match(relay.url, /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.equal(claudeApiRelayUrl(), relay.url);
  });

  it("sends a message request on with the real key and streams the answer back", async () => {
    const body = JSON.stringify({ model: "claude-sonnet", stream: true, messages: [{ role: "user", content: "hi" }] });
    const res = await ask("/v1/messages?beta=true", {
      body,
      headers: { "anthropic-version": "2023-06-01", "anthropic-beta": "x", authorization: "Bearer stray" },
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "text/event-stream");
    assert.equal(res.headers.get("request-id"), "req_1");
    assert.equal(await res.text(), "event: message_start\ndata: {}\n\nevent: message_stop\ndata: {}\n\n");

    assert.equal(seen.length, 1);
    const [call] = seen;
    assert.equal(call?.method, "POST");
    assert.equal(call?.url, "/v1/messages?beta=true");
    assert.equal(call?.body, body);
    assert.equal(call?.headers["x-api-key"], "sk-ant-real");
    assert.equal(call?.headers.authorization, undefined);
    assert.equal(call?.headers["anthropic-version"], "2023-06-01");
    assert.equal(call?.headers["anthropic-beta"], "x");
  });

  it("takes the relay key as a bearer token too", async () => {
    const res = await fetch(`${relay.url}/v1/messages/count_tokens`, {
      method: "POST",
      headers: { authorization: `Bearer ${claudeApiRelayToken(PREVIOUS, "cody")}` },
      body: "{}",
    });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { input_tokens: 7 });
    assert.equal(seen[0]?.headers["x-api-key"], "sk-ant-real");
  });

  it("refuses a request without a key it gave out, and sends nothing on", async () => {
    for (const key of ["sk-ant-real-but-not-ours", claudeApiRelayToken("elsewhere", "cody")]) {
      const res = await ask("/v1/messages?beta=true", { body: "{}", headers: { "x-api-key": key } });
      // Not 401, which Claude Code retries for minutes.
      assert.equal(res.status, 403);
      const answer = (await res.json()) as { type: string; error: { type: string; message: string } };
      assert.equal(answer.type, "error");
      assert.equal(answer.error.type, "authentication_error");
      assert.match(answer.error.message, /API key turned on in the model picker/);
    }
    assert.equal(seen.length, 0);
  });

  it("passes on only what Claude Code needs", async () => {
    for (const [method, path] of [
      ["GET", "/v1/files"],
      ["POST", "/v1/messages/batches"],
      ["POST", "/v1/messages/../files"],
      ["GET", "/v1/messages"],
      ["POST", "/api/oauth/token"],
    ] as const) {
      const res = await ask(path, method === "GET" ? { method } : { method, body: "{}" });
      assert.equal(res.status, 404, `${method} ${path}`);
      assert.equal(((await res.json()) as { error: { type: string } }).error.type, "not_found_error");
    }
    assert.equal(seen.length, 0);
    assert.equal((await ask("/v1/models?limit=5", { method: "GET" })).status, 200);
    assert.equal((await ask("/v1/models/claude-opus-4-1", { method: "GET" })).status, 200);
    assert.deepEqual(
      seen.map((call) => `${call.method} ${call.url}`),
      ["GET /v1/models?limit=5", "GET /v1/models/claude-opus-4-1"],
    );
  });

  it("refuses an agent the Keychain holds the key back from, in Anthropic's words", async () => {
    verdict = { ok: false, reason: "not_approved", message: "This agent isn't approved." };
    const res = await ask("/v1/messages?beta=true", { body: "{}" });
    assert.equal(res.status, 403);
    assert.deepEqual(await res.json(), {
      type: "error",
      error: { type: "permission_error", message: "This agent isn't approved." },
    });
    assert.equal(seen.length, 0);
  });

  it("refuses at once, with a 403 Claude Code does not retry, when the Keychain's key is not a key", async () => {
    verdict = claudeApiKeyFor("cody", { ANTHROPIC_API_KEY: "ファンフォ株式会社｜ab 天增转化方案" });
    const res = await ask("/v1/messages?beta=true", { body: "{}" });
    assert.equal(res.status, 403);
    const body = (await res.json()) as { error: { type: string; message: string } };
    assert.equal(body.error.type, "permission_error");
    assert.match(body.error.message, /not an Anthropic API key/);
    assert.equal(seen.length, 0);
  });

  it("answers 400, not a server error, when a request cannot even be sent on", async () => {
    // A key that passed no check: Node refuses it as a header value.
    verdict = { ok: true, key: "ファンフォ" };
    const res = await ask("/v1/messages?beta=true", { body: "{}" });
    assert.equal(res.status, 400);
    const body = (await res.json()) as { error: { type: string; message: string } };
    assert.equal(body.error.type, "invalid_request_error");
    assert.match(body.error.message, /could not send the request on to Anthropic/);
    assert.equal(seen.length, 0);
  });

  it("serves under a path of its own on another server (the Mac's way in)", async () => {
    const handler = claudeApiRelayHandler({ secrets: () => [SECRET], keyFor: () => verdict, upstream });
    const front = createServer((req, res) => {
      const url = req.url ?? "/";
      if (!url.startsWith("/claude-api/")) {
        res.writeHead(418).end();
        return;
      }
      handler(req, res, url.slice("/claude-api".length));
    });
    await new Promise<void>((resolve) => front.listen(0, "127.0.0.1", resolve));
    try {
      const port = (front.address() as { port: number }).port;
      const res = await fetch(`http://127.0.0.1:${port}/claude-api/v1/messages?beta=true`, {
        method: "POST",
        headers: { "x-api-key": claudeApiRelayToken(SECRET, "cody") },
        body: "{}",
      });
      assert.equal(res.status, 200);
      await res.text();
      assert.deepEqual(seen.map((call) => call.url), ["/v1/messages?beta=true"]);
      assert.equal(seen[0]?.headers["x-api-key"], "sk-ant-real");
    } finally {
      await new Promise<void>((resolve) => front.close(() => resolve()));
    }
  });

  it("serves as a route of the main server, body and stream untouched, and only there", async () => {
    const app = new Hono();
    app.use("*", async (c, next) => {
      // Stands in for the gateway check, which lets only the relay's paths through.
      if (!c.req.path.startsWith("/claude-api/")) return c.json({ error: "unauthorized" }, 401);
      await next();
    });
    app.all("/claude-api/*", claudeApiRelayRoute({ secrets: () => [SECRET], keyFor: () => verdict, upstream }));
    const server = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" });
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    try {
      const port = (server.address() as { port: number }).port;
      const body = JSON.stringify({ model: "claude", stream: true, messages: [{ role: "user", content: "x".repeat(200_000) }] });
      const res = await fetch(`http://127.0.0.1:${port}/claude-api/v1/messages?beta=true`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": claudeApiRelayToken(SECRET, "cody") },
        body,
      });
      assert.equal(res.status, 200);
      assert.equal(await res.text(), "event: message_start\ndata: {}\n\nevent: message_stop\ndata: {}\n\n");
      assert.equal(seen.length, 1);
      assert.equal(seen[0]?.url, "/v1/messages?beta=true");
      assert.equal(seen[0]?.body, body);
      assert.equal(seen[0]?.headers["x-api-key"], "sk-ant-real");

      // A raw path that leaves the relay's own (fetch would resolve it before
      // sending) is resolved before routing too: no way past the gateway check.
      const raw = (path: string, method = "POST") =>
        new Promise<number>((resolve, reject) => {
          const req = httpRequest(
            { host: "127.0.0.1", port, path, method, headers: { "x-api-key": claudeApiRelayToken(SECRET, "cody") } },
            (answer) => {
              answer.resume();
              resolve(answer.statusCode ?? 0);
            },
          );
          req.on("error", reject);
          req.end(method === "POST" ? "{}" : undefined);
        });
      assert.equal(await raw("/claude-api/../admin/x"), 401);
      assert.equal(await raw("/claude-api/%2e%2e/admin/x"), 401);
      assert.equal(await raw("/claude-api/v1/messages/../files", "GET"), 404);
      assert.equal(seen.length, 1);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("answers 502 when Anthropic cannot be reached", async () => {
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, "127.0.0.1", resolve));
    const deadPort = (closed.address() as { port: number }).port;
    await new Promise<void>((resolve) => closed.close(() => resolve()));
    const lonely = await startClaudeApiRelay({
      secrets: () => [SECRET],
      keyFor: () => ({ ok: true, key: "sk-ant-real" }),
      upstream: `http://127.0.0.1:${deadPort}`,
    });
    try {
      const res = await fetch(`${lonely.url}/v1/messages`, {
        method: "POST",
        headers: { "x-api-key": claudeApiRelayToken(SECRET, "cody") },
        body: "{}",
      });
      assert.equal(res.status, 502);
      assert.equal(((await res.json()) as { error: { type: string } }).error.type, "api_error");
    } finally {
      await lonely.close();
    }
  });
});
