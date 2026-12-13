import { createHmac } from "node:crypto";
import assert from "node:assert/strict";
import { afterEach, describe, it, type TestContext } from "node:test";

import type { ChatInstance } from "chat";

import {
  createImessageAdapter,
  fetchPhotonLineInfo,
  getImessageConnectError,
  imessageSecretKeys,
  photonApiBase,
  photonAttachmentIds,
  PhotonContactError,
  PhotonCredentialError,
  registerPhotonContact,
  registerPhotonWebhook,
  smsLink,
} from "./imessage-adapter.js";
import type { HydratableMessage } from "./lark-attachments.js";

const PROJECT_ID = "1a2b3c4d-5e6f-4a1b-8c2d-3e4f5a6b7c8d";
const CREDS = { projectId: PROJECT_ID, projectSecret: "secret-1" };
const BASIC = `Basic ${Buffer.from(`${PROJECT_ID}:secret-1`).toString("base64")}`;
const WEBHOOK_SECRET = "a3f8e29b5c7e9b2d";

type Call = { url: string; method: string; headers: Record<string, string>; body: unknown };

/** Mock `fetch` with a router; records every call. */
function mockFetch(
  t: TestContext,
  route: (call: Call) => { status?: number; body?: unknown } | undefined,
): Call[] {
  const calls: Call[] = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    const call: Call = {
      url: String(input),
      method: init?.method ?? "GET",
      headers,
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    };
    calls.push(call);
    const reply = route(call) ?? { status: 404, body: { succeed: false, code: "NOT_FOUND", message: "nope" } };
    return new Response(JSON.stringify(reply.body ?? null), {
      status: reply.status ?? 200,
      headers: { "Content-Type": "application/json" },
    });
  });
  return calls;
}

const ok = (data: unknown) => ({ status: 200, body: { succeed: true, data } });

describe("imessageSecretKeys", () => {
  it("names the per-agent Photon keys with the slug suffix", () => {
    assert.deepEqual(imessageSecretKeys("mori-support"), {
      projectId: "PHOTON_PROJECT_ID__MORI_SUPPORT",
      projectSecret: "PHOTON_PROJECT_SECRET__MORI_SUPPORT",
      webhookSecret: "PHOTON_WEBHOOK_SECRET__MORI_SUPPORT",
      webhookId: "PHOTON_WEBHOOK_ID__MORI_SUPPORT",
      lineType: "PHOTON_LINE_TYPE__MORI_SUPPORT",
      phoneNumber: "PHOTON_PHONE_NUMBER__MORI_SUPPORT",
    });
  });
});

describe("photonApiBase", () => {
  afterEach(() => {
    delete process.env.PHOTON_API_URL;
  });
  it("defaults to Spectrum Cloud and honors an override", () => {
    assert.equal(photonApiBase(), "https://spectrum.photon.codes");
    process.env.PHOTON_API_URL = "https://example.test/";
    assert.equal(photonApiBase(), "https://example.test");
  });
});

describe("fetchPhotonLineInfo", () => {
  it("reads a shared pool with Basic auth", async (t) => {
    const calls = mockFetch(t, (call) =>
      call.url.endsWith(`/projects/${PROJECT_ID}/imessage/`) ? ok({ type: "shared" }) : undefined,
    );
    assert.deepEqual(await fetchPhotonLineInfo(CREDS), { type: "shared", phoneNumbers: [] });
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.headers.authorization, BASIC);
  });

  it("lists the dedicated numbers, skipping unavailable and non-iMessage lines", async (t) => {
    mockFetch(t, (call) => {
      if (call.url.endsWith("/imessage/")) return ok({ type: "dedicated" });
      if (call.url.endsWith("/lines/")) {
        return ok({
          lines: [
            { platform: "imessage", phoneNumber: "+15550001111", status: "available" },
            { platform: "imessage", phoneNumber: "+15550002222", status: "unavailable" },
            { platform: "whatsapp_business", phoneNumberId: "x" },
          ],
        });
      }
      return undefined;
    });
    assert.deepEqual(await fetchPhotonLineInfo(CREDS), { type: "dedicated", phoneNumbers: ["+15550001111"] });
  });

  it("turns a refused pair into a credential error", async (t) => {
    mockFetch(t, () => ({ status: 401, body: { succeed: false, code: "UNAUTHORIZED", message: "bad" } }));
    await assert.rejects(fetchPhotonLineInfo(CREDS), PhotonCredentialError);
  });

  it("rejects a malformed project id without calling Photon", async (t) => {
    const calls = mockFetch(t, () => ok({ type: "shared" }));
    await assert.rejects(fetchPhotonLineInfo({ projectId: "nope", projectSecret: "x" }), PhotonCredentialError);
    assert.equal(calls.length, 0);
  });
});

describe("registerPhotonWebhook", () => {
  const url = "https://rt.example/api/agents/mori/channels/imessage/webhook";

  it("registers for message.received on the normalized schema and returns the legacy secret", async (t) => {
    const calls = mockFetch(t, (call) =>
      call.method === "POST"
        ? ok({ id: "wh_1", webhookUrl: url, signingSecret: "legacy", standardSigningSecret: "whsec_x" })
        : undefined,
    );
    assert.deepEqual(await registerPhotonWebhook(CREDS, url), { id: "wh_1", signingSecret: "legacy" });
    assert.equal(calls[0]!.url, `https://spectrum.photon.codes/projects/${PROJECT_ID}/webhooks/`);
    assert.deepEqual(calls[0]!.body, {
      webhookUrl: url,
      schemaVersion: "normalized-events.v1",
      eventTypes: ["message.received"],
    });
  });

  it("replaces a registration for the same URL it lost track of (409)", async (t) => {
    let posts = 0;
    const calls = mockFetch(t, (call) => {
      if (call.method === "POST") {
        posts += 1;
        return posts === 1
          ? { status: 409, body: { succeed: false, code: "CONFLICT", message: "already registered" } }
          : ok({ id: "wh_new", webhookUrl: url, signingSecret: "fresh" });
      }
      if (call.method === "GET") return ok([{ id: "wh_old", webhookUrl: url }, { id: "wh_other", webhookUrl: "https://x" }]);
      if (call.method === "DELETE") return ok({ id: "wh_old" });
      return undefined;
    });
    assert.deepEqual(await registerPhotonWebhook(CREDS, url), { id: "wh_new", signingSecret: "fresh" });
    const deletes = calls.filter((call) => call.method === "DELETE").map((call) => call.url);
    assert.deepEqual(deletes, [`https://spectrum.photon.codes/projects/${PROJECT_ID}/webhooks/wh_old`]);
  });
});

describe("registerPhotonContact", () => {
  it("registers a shared-pool person and returns their assigned number", async (t) => {
    const calls = mockFetch(t, (call) =>
      call.method === "POST" && call.url.endsWith("/users/")
        ? ok({ id: "u_1", phoneNumber: "+819012345678", assignedPhoneNumber: "+15557654321" })
        : undefined,
    );
    const contact = await registerPhotonContact(
      CREDS,
      { type: "shared", phoneNumber: null },
      { phoneNumber: "+819012345678", firstName: "Aki" },
    );
    assert.deepEqual(contact, { phoneNumber: "+819012345678", textNumber: "+15557654321", userId: "u_1" });
    assert.deepEqual(calls[0]!.body, { type: "shared", phoneNumber: "+819012345678", firstName: "Aki" });
  });

  it("points everyone at a dedicated line without calling Photon", async (t) => {
    const calls = mockFetch(t, () => undefined);
    const contact = await registerPhotonContact(
      CREDS,
      { type: "dedicated", phoneNumber: "+15550001111" },
      { phoneNumber: "+819012345678" },
    );
    assert.equal(contact.textNumber, "+15550001111");
    assert.equal(calls.length, 0);
  });

  it("refuses a number without a country code", async () => {
    await assert.rejects(
      registerPhotonContact(CREDS, { type: "shared", phoneNumber: null }, { phoneNumber: "09012345678" }),
      (err: unknown) => err instanceof PhotonContactError && err.code === "invalid_number",
    );
  });

  it("reports a full shared pool", async (t) => {
    mockFetch(t, () => ({
      status: 403,
      body: { succeed: false, code: "MAX_SHARED_USERS", message: "maxSharedUsers reached" },
    }));
    // 403 reads as credentials first — a full pool must come back as 409/402
    // or carry pool wording on another status to count as full.
    await assert.rejects(
      registerPhotonContact(CREDS, { type: "shared", phoneNumber: null }, { phoneNumber: "+819012345678" }),
      PhotonCredentialError,
    );
  });

  it("maps pool-limit wording to pool_full", async (t) => {
    mockFetch(t, () => ({
      status: 400,
      body: { succeed: false, code: "LIMIT_EXCEEDED", message: "maxSharedUsers reached for this project" },
    }));
    await assert.rejects(
      registerPhotonContact(CREDS, { type: "shared", phoneNumber: null }, { phoneNumber: "+819012345678" }),
      (err: unknown) => err instanceof PhotonContactError && err.code === "pool_full",
    );
  });
});

describe("smsLink", () => {
  it("opens Messages on the number with the body typed in", () => {
    assert.equal(smsLink("+15557654321", "Hi Mori"), "sms:+15557654321?&body=Hi%20Mori");
    assert.equal(smsLink("+15557654321"), "sms:+15557654321");
  });
});

describe("photonAttachmentIds", () => {
  it("walks attachments, voice memos, replies and albums in order", () => {
    assert.deepEqual(
      photonAttachmentIds({
        type: "group",
        items: [
          { content: { type: "attachment", id: "a1" } },
          { content: { type: "text" } },
          { content: { type: "reply", content: { type: "voice", id: "v1" } } },
          { content: { type: "attachment" } },
        ],
      }),
      ["a1", "v1", null],
    );
    assert.deepEqual(photonAttachmentIds({ type: "text" }), []);
  });
});

// --- the adapter ------------------------------------------------------------

const SLUG = "mori";
const KEYS = imessageSecretKeys(SLUG);

function setEnv(): void {
  process.env[KEYS.projectId] = PROJECT_ID;
  process.env[KEYS.projectSecret] = "secret-1";
  process.env[KEYS.webhookSecret] = WEBHOOK_SECRET;
}

function signedRequest(payload: unknown, secret = WEBHOOK_SECRET, timestamp = Math.floor(Date.now() / 1000)): Request {
  const body = JSON.stringify(payload);
  const signature = `v0=${createHmac("sha256", secret).update(`v0:${timestamp}:${body}`).digest("hex")}`;
  return new Request("https://rt.example/api/agents/mori/channels/imessage/webhook", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Spectrum-Signature": signature,
      "X-Spectrum-Timestamp": String(timestamp),
      "X-Spectrum-Event": "messages",
      "X-Spectrum-Webhook-Id": "wh_1",
    },
    body,
  });
}

function messagesEvent(overrides: { spaceType?: string; content?: unknown } = {}) {
  const space = { id: "any;-;+819012345678", platform: "iMessage", type: overrides.spaceType ?? "dm", phone: "shared" };
  return {
    event: "messages",
    space,
    message: {
      id: "spc-msg-1",
      platform: "iMessage",
      direction: "inbound",
      timestamp: new Date().toISOString(),
      sender: { id: "+819012345678", platform: "iMessage" },
      space,
      content: overrides.content ?? { type: "text", text: "こんにちは" },
    },
  };
}

type Processed = { threadId: string; message: { text: string; author: { userId: string } } };

async function adapterWithChat(t: TestContext) {
  setEnv();
  // Photon is unreachable in tests: initialize must swallow that.
  mockFetch(t, () => ({ status: 503, body: { succeed: false, code: "DOWN", message: "unavailable" } }));
  const adapter = createImessageAdapter({
    agentSlug: SLUG,
    envKeys: { projectId: KEYS.projectId, projectSecret: KEYS.projectSecret, webhookSecret: KEYS.webhookSecret },
    userName: "Mori",
  });
  const processed: Processed[] = [];
  const chat = {
    processMessage: (_adapter: unknown, threadId: string, message: Processed["message"]) => {
      processed.push({ threadId, message });
    },
  } as unknown as ChatInstance;
  await adapter.initialize(chat);
  return { adapter, processed };
}

describe("createImessageAdapter", () => {
  afterEach(() => {
    for (const key of Object.values(KEYS)) delete process.env[key];
  });

  it("survives Photon being unreachable at initialize and records why", async (t) => {
    const { adapter } = await adapterWithChat(t);
    assert.equal(adapter.userName, "Mori");
    assert.ok(getImessageConnectError(SLUG));
  });

  it("routes a signed DM into the chat pipeline", async (t) => {
    const { adapter, processed } = await adapterWithChat(t);
    const response = await adapter.handleWebhook(signedRequest(messagesEvent()));
    assert.equal(response.status, 200);
    assert.equal(processed.length, 1);
    assert.equal(processed[0]!.message.text, "こんにちは");
    assert.equal(processed[0]!.message.author.userId, "+819012345678");
    assert.match(processed[0]!.threadId, /^imessage:any;-;\+819012345678~shared$/);
  });

  it("drops group chats", async (t) => {
    const { adapter, processed } = await adapterWithChat(t);
    const response = await adapter.handleWebhook(signedRequest(messagesEvent({ spaceType: "group" })));
    assert.equal(response.status, 200);
    assert.equal(processed.length, 0);
  });

  it("rejects a delivery signed with another secret", async (t) => {
    const { adapter, processed } = await adapterWithChat(t);
    const response = await adapter.handleWebhook(signedRequest(messagesEvent(), "not-the-secret"));
    assert.equal(response.status, 401);
    assert.equal(processed.length, 0);
  });

  it("rejects a stale delivery", async (t) => {
    const { adapter } = await adapterWithChat(t);
    const response = await adapter.handleWebhook(
      signedRequest(messagesEvent(), WEBHOOK_SECRET, Math.floor(Date.now() / 1000) - 3600),
    );
    assert.equal(response.status, 400);
  });

  it("fetches inbound attachment bytes through Photon for the hydrator", async (t) => {
    setEnv();
    mockFetch(t, () => undefined);
    const fetched: Array<{ guid: string; phone: string | undefined }> = [];
    const adapter = createImessageAdapter({
      agentSlug: SLUG,
      envKeys: { projectId: KEYS.projectId, projectSecret: KEYS.projectSecret, webhookSecret: KEYS.webhookSecret },
      userName: "Mori",
      fetchAttachment: async (_app, guid, phone) => {
        fetched.push({ guid, phone });
        return { read: async () => new Uint8Array([1, 2, 3]) };
      },
    });
    // Stand in for a built spectrum-ts instance.
    (adapter as unknown as { app: unknown }).app = { stop: async () => undefined };
    const event = messagesEvent({ content: { type: "attachment", id: "att-guid", name: "a.png", mimeType: "image/png" } });
    const message = {
      id: "spc-msg-1",
      text: "",
      attachments: [{ type: "image", name: "a.png", mimeType: "image/png", size: 3 }],
      raw: event.message,
    } as unknown as HydratableMessage;
    await adapter.hydrateInboundAttachments(message);
    const attachment = message.attachments[0] as unknown as { fetchData?: () => Promise<Buffer> };
    assert.ok(attachment.fetchData);
    const bytes = await attachment.fetchData();
    assert.deepEqual([...bytes], [1, 2, 3]);
    // Fetched once even when read twice.
    await attachment.fetchData();
    assert.deepEqual(fetched, [{ guid: "att-guid", phone: "shared" }]);
  });

  it("refuses edits so replies are posted once", async (t) => {
    const { adapter } = await adapterWithChat(t);
    await assert.rejects(adapter.editMessage("imessage:any;-;+819012345678~shared", "m1", "hi"));
  });

  it("stops the Photon client on disconnect", async (t) => {
    setEnv();
    mockFetch(t, () => undefined);
    const adapter = createImessageAdapter({
      agentSlug: SLUG,
      envKeys: { projectId: KEYS.projectId, projectSecret: KEYS.projectSecret, webhookSecret: KEYS.webhookSecret },
      userName: "Mori",
    });
    let stopped = 0;
    (adapter as unknown as { app: unknown }).app = { stop: async () => void (stopped += 1) };
    await adapter.disconnect();
    assert.equal(stopped, 1);
    assert.equal(adapter.app, null);
  });
});
