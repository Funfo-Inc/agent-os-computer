import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { WebSocketServer, type WebSocket } from "ws";

import { resolveChannelsForAgent, slackSecretKeys } from "./channels.js";
import { buildAgentSlackManifest } from "./slack-manifest.js";
import { createSlackAnswerHandler, encodeAnswerValue, SLACK_ANSWER_ACTION_PREFIX } from "./slack-questions.js";
import { inspectSlackSocketTokens, readSocketAppId } from "./slack-socket.js";
import { WorkspaceSlackSocketAdapter } from "./slack-socket-adapter.js";

test("the local manifest configures socket delivery with no HTTP or OAuth callbacks", () => {
  const manifest = buildAgentSlackManifest({ agentSlug: "sales", name: "Sales", socketMode: true });
  const settings = manifest.settings as { socket_mode_enabled: boolean; event_subscriptions: { bot_events: string[] }; interactivity: { is_enabled: boolean } };
  assert.equal(settings.socket_mode_enabled, true);
  assert.equal(settings.interactivity.is_enabled, true);
  assert.ok(settings.event_subscriptions.bot_events.includes("app_mention"));
  assert.ok(settings.event_subscriptions.bot_events.includes("message.im"));
  assert.doesNotMatch(JSON.stringify(manifest), /request_url|redirect_urls/);
});

test("the channel resolver selects the Mac socket and the Cloud webhook independently", (t) => {
  const slug = "socket-resolver-test";
  const keys = slackSecretKeys(slug);
  t.after(() => { for (const key of Object.values(keys)) delete process.env[key]; });
  process.env[keys.botToken] = "xoxb-test";
  process.env[keys.appToken] = "xapp-test";
  process.env[keys.teamId] = "T1";
  const storage = {} as Parameters<typeof resolveChannelsForAgent>[3];
  const resolve = (edition: "local" | "cloud") =>
    resolveChannelsForAgent({ slack: { enabled: true } }, "Test", slug, storage, edition)?.adapters.slack;
  const socket = resolve("local");
  assert.ok(socket && "adapter" in socket && socket.adapter instanceof WorkspaceSlackSocketAdapter);
  assert.equal(resolve("cloud"), undefined);
  process.env[keys.signingSecret] = "test-signing-secret";
  const webhook = resolve("cloud");
  assert.ok(webhook && "adapter" in webhook && !(webhook.adapter instanceof WorkspaceSlackSocketAdapter));
  delete process.env[keys.teamId];
  assert.equal(resolve("local"), undefined);
});

test("the Cloud webhook takes no forwarded event, whatever the environment holds", async (t) => {
  const slug = "forwarded-event-test";
  const keys = slackSecretKeys(slug);
  const globals = ["SLACK_SOCKET_FORWARDING_SECRET", "SLACK_APP_TOKEN"];
  t.after(() => { for (const key of [...Object.values(keys), ...globals]) delete process.env[key]; });
  process.env[keys.botToken] = "xoxb-test";
  process.env[keys.signingSecret] = "test-signing-secret";
  const storage = {} as Parameters<typeof resolveChannelsForAgent>[3];
  // Left to itself the adapter trusts a request that carries either of these
  // values and skips Slack's signature check on the public webhook.
  for (const name of globals) {
    for (const key of globals) delete process.env[key];
    process.env[name] = "value-someone-else-knows";
    const slack = resolveChannelsForAgent({ slack: { enabled: true } }, "Test", slug, storage, "cloud")?.adapters.slack;
    assert.ok(slack && "adapter" in slack);
    const forged = new Request("https://computer.example/webhooks/slack", {
      method: "POST",
      headers: { "x-slack-socket-token": "value-someone-else-knows", "content-type": "application/json" },
      body: JSON.stringify({ eventType: "nothing-routes-this", body: {} }),
    });
    assert.equal((await slack.adapter.handleWebhook(forged)).status, 401, name);
  }
});

test("validates that both tokens identify the same Slack app", async (t) => {
  const results: Record<string, object> = {
    "auth.test": { bot_id: "B1", user_id: "U1", team_id: "T1" },
    "bots.info": { bot: { app_id: "A1" } },
    "apps.connections.open": { url: "wss://slack.invalid/ticket" },
  };
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const method = new URL(url).pathname.split("/").pop()!;
    assert.equal(new Headers(init.headers).get("authorization"), method === "apps.connections.open" ? "Bearer xapp-test" : "Bearer xoxb-test");
    return Response.json({ ok: true, ...results[method] });
  });
  assert.equal((await inspectSlackSocketTokens("xapp-test", "xoxb-test", async () => "A1")).teamId, "T1");
  await assert.rejects(inspectSlackSocketTokens("xapp-test", "xoxb-test", async () => "A2"), /different Slack apps/);
  await assert.rejects(inspectSlackSocketTokens("xoxp-user", "xoxb-test"), /app-level token/);
});

test("delivers mentions, DMs, replies and button presses through the Slack socket adapter", { timeout: 22_000 }, async (t) => {
  const server = createServer();
  const sockets = new WebSocketServer({ server });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  let adapter: WorkspaceSlackSocketAdapter | undefined;
  t.after(async () => {
    await adapter?.disconnect();
    for (const peer of sockets.clients) peer.terminate();
    sockets.close();
    server.close();
  });
  const host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  const url = `ws://${host}/socket`;
  const posted: URLSearchParams[] = [];
  const unexpected: string[] = [];
  server.on("request", async (req, res) => {
    let result: Record<string, unknown>;
    switch (req.url) {
      case "/api/apps.connections.open":
        result = { ok: true, url };
        break;
      case "/api/users.info":
        result = { ok: true, user: { id: "U2", name: "teammate", profile: {} } };
        break;
      case "/api/agents.sessions.rename":
        result = { ok: true };
        break;
      case "/api/chat.postMessage": {
        let body = "";
        for await (const chunk of req) body += chunk;
        posted.push(new URLSearchParams(body));
        result = { ok: true, ts: "123.457", channel: "C123" };
        break;
      }
      default:
        unexpected.push(req.url ?? "");
        result = { ok: false, error: "unexpected_method" };
    }
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(result));
  });
  sockets.on("connection", (peer) => peer.send(JSON.stringify({ type: "hello", connection_info: { app_id: "A1" } })));
  assert.equal(await readSocketAppId(url), "A1");

  const socketForwardingSecret = "test-local-forward";
  const handleAnswer = createSlackAnswerHandler({ socketForwardingSecret });
  adapter = new WorkspaceSlackSocketAdapter("T1", {
    botToken: "xoxb-test", appToken: "xapp-test", botUserId: "U_BOT", agentView: true,
    socketForwardingSecret, apiUrl: `http://${host}/api/`,
  });
  const messages = new EventEmitter();
  const processed: string[] = [];
  const connected = once(sockets, "connection");
  await adapter.initialize({
    getState: () => ({
      get: async () => null, set: async () => {}, setIfNotExists: async () => true,
      isSubscribed: async () => false,
    }),
    processMessage: async (_adapter: unknown, threadId: string, build: () => Promise<{ text: string }>) => {
      const message = await build();
      processed.push(threadId);
      messages.emit("processed", threadId, message.text);
    },
    processAction: handleAnswer,
  } as unknown as Parameters<typeof adapter.initialize>[0]);
  const [peer] = await connected as [WebSocket];

  async function send(id: string, type: string, payload: object, connection = peer) {
    const ack = once(connection, "message");
    connection.send(JSON.stringify({ envelope_id: id, type, payload }));
    assert.equal(JSON.parse((await ack)[0].toString()).envelope_id, id);
  }
  const mention = { type: "app_mention", text: "<@U_BOT> hi", ts: "123.456", channel: "C123", user: "U2" };
  await send("other", "events_api", { type: "event_callback", team_id: "T2", event_id: "other", event: mention });
  const receivedMention = once(messages, "processed");
  await send("mention", "events_api", { type: "event_callback", team_id: "T1", event_id: "mention", event: mention });
  const [threadId] = await receivedMention;
  assert.equal(threadId, "slack:C123:123.456");
  await adapter.postMessage(threadId, "I received it.");
  assert.equal(posted[0]?.get("channel"), "C123");
  assert.equal(posted[0]?.get("thread_ts"), "123.456");
  assert.equal(posted[0]?.get("text"), "I received it.");

  const receivedDm = once(messages, "processed");
  await send("dm", "events_api", {
    type: "event_callback", team_id: "T1", event_id: "dm",
    event: { type: "message", user: "U2", channel: "D2", channel_type: "im", text: "hello", ts: "124.001" },
  });
  assert.deepEqual(await receivedDm, ["slack:D2:124.001", "hello"]);

  const receivedAnswer = once(messages, "processed");
  await send("press", "interactive", {
    type: "block_actions", api_app_id: "A1", team: { id: "T1" }, user: { id: "U2" }, channel: { id: "C123" },
    message: { ts: "123.457", thread_ts: "123.456" },
    actions: [{ action_id: `${SLACK_ANSWER_ACTION_PREFIX}0`, value: encodeAnswerValue({ label: "Go ahead", forUserId: "U2" }) }],
  });
  const [answerThreadId, answer] = await receivedAnswer;
  assert.equal(answerThreadId, threadId);
  assert.match(answer, /\[Answer: Go ahead\]/);
  assert.deepEqual(processed, [threadId, "slack:D2:124.001", threadId]);
  assert.deepEqual(unexpected, []);
  // Slack asks a running app to open a fresh socket when it rotates the URL.
  const reconnected = once(sockets, "connection");
  peer.send(JSON.stringify({ type: "disconnect", reason: "refresh_requested" }));
  const [nextPeer] = await reconnected as [WebSocket];
  const afterReconnect = once(messages, "processed");
  await send("after-reconnect", "events_api", {
    type: "event_callback", team_id: "T1", event_id: "after-reconnect", event: { ...mention, ts: "125.001" },
  }, nextPeer);
  assert.equal((await afterReconnect)[0], "slack:C123:125.001");
  const closed = once(nextPeer, "close");
  await adapter.disconnect();
  await closed;
});
