import { createHmac } from "node:crypto";
import assert from "node:assert/strict";
import { afterEach, describe, it, type TestContext } from "node:test";

import type { ChatInstance } from "chat";

import {
  agentMailWebhooksFor,
  automatedEmailReason,
  createAgentMailWebhook,
  createEmailAdapter,
  createSenderLimiter,
  deleteAgentMailWebhook,
  emailSecretKeys,
  emailTrustNote,
  EmailCredentialError,
  fetchAgentMailInbox,
  htmlToText,
  inboxIdentityPatch,
  inboundEmailText,
  parseEmailAddress,
  updateAgentMailInbox,
  verifySvixSignature,
} from "./email-adapter.js";

const SECRET = `whsec_${Buffer.from("test-signing-key").toString("base64")}`;
const KEYS = emailSecretKeys("sana");
const INBOX = "sana@ask.example.com";

type Call = { url: string; method: string; headers: Record<string, string>; body: unknown };

function mockFetch(
  t: TestContext,
  route: (call: Call) => { status?: number; body?: unknown; headers?: Record<string, string>; bytes?: Buffer },
): Call[] {
  const calls: Call[] = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const call: Call = {
      url: String(input),
      method: init?.method ?? "GET",
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    };
    calls.push(call);
    const reply = route(call);
    if (reply.bytes) return new Response(new Uint8Array(reply.bytes), { status: reply.status ?? 200 });
    return new Response(reply.body === undefined ? "" : JSON.stringify(reply.body), {
      status: reply.status ?? 200,
      headers: reply.headers,
    });
  });
  return calls;
}

function sign(body: string, id = "msg_1", timestamp = String(Math.floor(Date.now() / 1000)), secret = SECRET) {
  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  const signature = createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest("base64");
  return { "svix-id": id, "svix-timestamp": timestamp, "svix-signature": `v1,${signature}` };
}

function received(overrides: Record<string, unknown> = {}, event: Record<string, unknown> = {}) {
  return {
    type: "event",
    event_type: "message.received",
    event_id: "evt_1",
    thread: { thread_id: "thd_1", message_count: 1 },
    message: {
      inbox_id: INBOX,
      thread_id: "thd_1",
      message_id: "<abc@mail.example.org>",
      from: "Yamada Taro <Taro@Example.org>",
      to: [INBOX],
      subject: "Pricing question",
      text: "How much is it?\n\n> quoted history",
      extracted_text: "How much is it?",
      timestamp: "2026-11-04T01:00:00Z",
      labels: ["received"],
      ...overrides,
    },
    ...event,
  };
}

type Processed = { threadId: string; message: () => Promise<{ text: string; id: string; author: { userId: string; fullName: string }; attachments: Array<{ name?: string; fetchData?: () => Promise<Buffer> }> }> };

async function adapterWithChat(
  limiter?: (sender: string) => string | null,
  untrustedLimiter?: (sender: string) => string | null,
) {
  process.env[KEYS.apiKey] = "am_test";
  process.env[KEYS.inboxId] = INBOX;
  process.env[KEYS.inboxEmail] = INBOX;
  process.env[KEYS.webhookSecret] = SECRET;
  const adapter = createEmailAdapter({ agentSlug: "sana", envKeys: KEYS, userName: "Sana", limiter, untrustedLimiter });
  const processed: Processed[] = [];
  const chat = {
    processMessage: async (_adapter: unknown, threadId: string, message: Processed["message"]) => {
      processed.push({ threadId, message });
    },
  } as unknown as ChatInstance;
  await adapter.initialize(chat);
  return { adapter, processed };
}

async function deliver(adapter: ReturnType<typeof createEmailAdapter>, event: unknown, headers?: Record<string, string>) {
  const body = JSON.stringify(event);
  return adapter.handleWebhook(
    new Request("https://computer.example.com/webhook", { method: "POST", body, headers: headers ?? sign(body) }),
  );
}

afterEach(() => {
  for (const key of Object.values(KEYS)) delete process.env[key];
  delete process.env.AGENTMAIL_API_URL;
});

describe("verifySvixSignature", () => {
  const now = 1_800_000_000_000;
  const timestamp = String(now / 1000);
  const signed = (body: string) => sign(body, "msg_1", timestamp);

  it("accepts AgentMail's signature over the exact bytes", () => {
    const h = signed("{}");
    assert.equal(verifySvixSignature("{}", { id: h["svix-id"], timestamp, signature: h["svix-signature"] }, SECRET, now), true);
  });

  it("accepts any of several signatures, as during a secret rotation", () => {
    const h = signed("{}");
    const signature = `v1,bm9wZQ== ${h["svix-signature"]}`;
    assert.equal(verifySvixSignature("{}", { id: "msg_1", timestamp, signature }, SECRET, now), true);
  });

  it("rejects a changed body, a wrong secret, a stale timestamp and missing headers", () => {
    const h = signed("{}");
    const good = { id: "msg_1", timestamp, signature: h["svix-signature"] };
    assert.equal(verifySvixSignature('{"a":1}', good, SECRET, now), false);
    assert.equal(verifySvixSignature("{}", good, `whsec_${Buffer.from("other").toString("base64")}`, now), false);
    assert.equal(verifySvixSignature("{}", good, SECRET, now + 6 * 60 * 1000), false);
    assert.equal(verifySvixSignature("{}", { ...good, signature: null }, SECRET, now), false);
  });
});

describe("parseEmailAddress", () => {
  it("reads both address forms and lowercases", () => {
    assert.deepEqual(parseEmailAddress("Taro@Example.org"), { address: "taro@example.org", name: "" });
    assert.deepEqual(parseEmailAddress('"Yamada, Taro" <Taro@Example.org>'), { address: "taro@example.org", name: "Yamada, Taro" });
  });

  it("refuses what isn't an address", () => {
    assert.equal(parseEmailAddress("not an address"), null);
    assert.equal(parseEmailAddress(undefined), null);
  });
});

describe("automatedEmailReason", () => {
  const person = { from: "Taro <taro@example.org>", subject: "Hello" };

  it("lets a person through", () => {
    assert.equal(automatedEmailReason(person, INBOX), null);
    assert.equal(automatedEmailReason({ ...person, headers: { "Auto-Submitted": "no" } }, INBOX), null);
  });

  it("stops everything that could start a mail loop", () => {
    const cases: Array<Record<string, unknown>> = [
      { headers: { "Auto-Submitted": "auto-replied" } },
      { headers: { precedence: "bulk" } },
      { headers: { "X-Autoreply": "yes" } },
      { headers: { "X-Auto-Response-Suppress": "All" } },
      { headers: { "List-Unsubscribe": "<mailto:u@example.org>" } },
      { from: "MAILER-DAEMON@example.org" },
      { from: "no-reply@example.org" },
      { from: "notifications@example.org" },
      { subject: "Automatic reply: Hello" },
      { subject: "Out of office" },
      { subject: "Undeliverable: Hello" },
      { subject: "自動応答: こんにちは" },
      { from: `Sana <${INBOX}>` },
      { from: "" },
    ];
    for (const overrides of cases) {
      assert.notEqual(automatedEmailReason({ ...person, ...overrides }, INBOX), null, JSON.stringify(overrides));
    }
  });

  it("doesn't mistake a person discussing the subject for a robot", () => {
    assert.equal(automatedEmailReason({ ...person, subject: "Does Sana do auto replies?" }, INBOX), null);
    assert.equal(automatedEmailReason({ ...person, from: "notifications.lead@example.org" }, INBOX), "automated sender");
    assert.equal(automatedEmailReason({ ...person, from: "noriko@example.org" }, INBOX), null);
  });
});

describe("createSenderLimiter", () => {
  it("caps a sender per hour and per day, and the inbox per hour", () => {
    let now = 0;
    const limit = createSenderLimiter({ perSenderHour: 2, perSenderDay: 3, inboxHour: 4 }, () => now);
    assert.equal(limit("a@x"), null);
    assert.equal(limit("a@x"), null);
    assert.equal(limit("a@x"), "sender hourly cap");
    now = 60 * 60 * 1000 + 1;
    assert.equal(limit("a@x"), null);
    assert.equal(limit("a@x"), "sender daily cap");
    assert.equal(limit("b@x"), null);
    assert.equal(limit("c@x"), null);
    assert.equal(limit("d@x"), null);
    assert.equal(limit("e@x"), "inbox hourly cap");
    now = 26 * 60 * 60 * 1000;
    assert.equal(limit("a@x"), null);
  });
});

describe("inboundEmailText", () => {
  it("prefers the new words over the quoted history", () => {
    assert.equal(inboundEmailText({ text: "new\n> old", extracted_text: "new" }, "Hi"), "new");
  });

  it("reads the whole message of a forward, which extraction can drop", () => {
    assert.equal(inboundEmailText({ text: "the forward", extracted_text: "" }, "Fwd: Hi"), "the forward");
    assert.equal(inboundEmailText({ text: "the forward", extracted_text: "note" }, "転送: Hi"), "the forward");
  });

  it("falls back to HTML-only mail", () => {
    assert.equal(
      inboundEmailText({ html: "<style>p{}</style><p>Hello &amp; welcome</p><p>Line 2<br>Line 3</p>" }, "Hi"),
      "Hello & welcome\nLine 2\nLine 3",
    );
  });

  it("cuts off a huge email and says so", () => {
    const text = inboundEmailText({ text: "x".repeat(30_000) }, "Hi");
    assert.ok(text.length < 21_000);
    assert.ok(text.endsWith("[The rest of this email was cut off.]"));
  });

  it("strips tags and scripts", () => {
    assert.equal(htmlToText('<script>alert(1)</script><div>Hi <b>there</b></div>'), "Hi there");
  });
});

describe("AgentMail API", () => {
  it("validates the key and inbox together, and names what's wrong", async (t) => {
    const calls = mockFetch(t, (call) =>
      call.url.endsWith("/v0/inboxes/sana%40ask.example.com")
        ? { body: { inbox_id: INBOX, email: INBOX, display_name: "Sana" } }
        : { status: 404, body: { name: "NotFoundError", code: "not_found", message: "Not found" } },
    );
    assert.deepEqual(await fetchAgentMailInbox("am_key", INBOX), { inboxId: INBOX, email: INBOX, displayName: "Sana", hasSignature: false, paused: false });
    assert.equal(calls[0]!.headers.authorization, "Bearer am_key");
    await assert.rejects(fetchAgentMailInbox("am_key", "nobody@x"), EmailCredentialError);
  });

  it("calls a rejected key a credential error", async (t) => {
    mockFetch(t, () => ({ status: 401, body: { name: "UnauthorizedError", code: "unknown_api_key", message: "Unauthorized" } }));
    await assert.rejects(fetchAgentMailInbox("am_bad", INBOX), EmailCredentialError);
  });

  it("subscribes to everything but blocked mail, on this one inbox", async (t) => {
    const calls = mockFetch(t, () => ({ body: { webhook_id: "wh_1", secret: SECRET } }));
    assert.deepEqual(await createAgentMailWebhook("am_key", { url: "https://c/hook", inboxId: INBOX }), { id: "wh_1", secret: SECRET });
    assert.deepEqual(calls[0]!.body, {
      url: "https://c/hook",
      event_types: ["message.received", "message.received.unauthenticated", "message.received.spam"],
      inbox_ids: [INBOX],
    });
  });

  it("finds webhooks left on the URL, and treats a missing one as deleted", async (t) => {
    mockFetch(t, (call) =>
      call.method === "DELETE"
        ? { status: 404, body: { code: "not_found", message: "gone" } }
        : { body: { webhooks: [{ webhook_id: "wh_1", url: "https://c/hook" }, { webhook_id: "wh_2", url: "https://other" }] } },
    );
    assert.deepEqual(await agentMailWebhooksFor("am_key", "https://c/hook"), ["wh_1"]);
    await deleteAgentMailWebhook("am_key", "wh_gone");
  });

  it("names an unnamed inbox after the agent, without touching what the operator set", () => {
    assert.deepEqual(inboxIdentityPatch({ displayName: null, hasSignature: false }, "Sana"), { display_name: "Sana", signature: { text: "Sana" } });
    assert.deepEqual(inboxIdentityPatch({ displayName: "AgentMail", hasSignature: false }, "Sana"), { display_name: "Sana", signature: { text: "Sana" } });
    assert.deepEqual(inboxIdentityPatch({ displayName: "Agent OS Support", hasSignature: false }, "Sana"), { signature: { text: "Sana" } });
    assert.deepEqual(inboxIdentityPatch({ displayName: null, hasSignature: true }, "Sana"), { display_name: "Sana" });
    assert.equal(inboxIdentityPatch({ displayName: "Agent OS Support", hasSignature: true }, "Sana"), null);
    assert.equal(inboxIdentityPatch({ displayName: null, hasSignature: false }, "  "), null);
  });

  it("patches the inbox by id", async (t) => {
    const calls = mockFetch(t, () => ({ body: {} }));
    await updateAgentMailInbox("am_key", INBOX, { display_name: "Sana" });
    assert.equal(calls[0]!.method, "PATCH");
    assert.ok(calls[0]!.url.endsWith(`/v0/inboxes/${encodeURIComponent(INBOX)}`));
    assert.deepEqual(calls[0]!.body, { display_name: "Sana" });
  });

  it("honors the EU API base", async (t) => {
    process.env.AGENTMAIL_API_URL = "https://api.agentmail.eu/";
    const calls = mockFetch(t, () => ({ body: { inbox_id: INBOX, email: INBOX } }));
    await fetchAgentMailInbox("am_key", INBOX);
    assert.ok(calls[0]!.url.startsWith("https://api.agentmail.eu/v0/inboxes/"));
  });
});

describe("EmailAdapter webhook", () => {
  it("refuses a bad signature before reading anything", async () => {
    const { adapter, processed } = await adapterWithChat();
    const event = received();
    const response = await deliver(adapter, event, sign(JSON.stringify(event), "msg_1", undefined, `whsec_${Buffer.from("other").toString("base64")}`));
    assert.equal(response.status, 401);
    assert.equal(processed.length, 0);
  });

  it("is 503 until configured, so AgentMail retries", async () => {
    const { adapter } = await adapterWithChat();
    delete process.env[KEYS.webhookSecret];
    assert.equal((await deliver(adapter, received())).status, 503);
  });

  it("hands a person's email to the agent, as one DM per thread", async () => {
    const { adapter, processed } = await adapterWithChat();
    assert.equal((await deliver(adapter, received())).status, 200);
    assert.equal(processed.length, 1);
    assert.equal(adapter.isDM(), true);
    const message = await processed[0]!.message();
    assert.equal(message.id, "<abc@mail.example.org>");
    assert.equal(message.author.userId, "taro@example.org");
    assert.equal(message.author.fullName, "Yamada Taro");
    assert.equal(message.text, "Subject: Pricing question\n\nHow much is it?");
    assert.deepEqual(adapter.decodeThreadId(processed[0]!.threadId), { inboxId: INBOX, threadId: "thd_1" });
  });

  it("leaves the subject off a later message in the thread", async () => {
    const { adapter, processed } = await adapterWithChat();
    await deliver(adapter, received({ subject: "Re: Pricing question" }, { thread: { thread_id: "thd_1", message_count: 3 } }));
    assert.equal((await processed[0]!.message()).text, "How much is it?");
  });

  it("ignores blocked mail and other event types, with a 200 so nothing retries", async () => {
    const { adapter, processed } = await adapterWithChat();
    for (const event_type of ["message.received.blocked", "message.bounced", "message.sent"]) {
      assert.equal((await deliver(adapter, received({}, { event_type, event_id: event_type }))).status, 200);
    }
    assert.equal(processed.length, 0);
  });

  it("honors the block list for a sender who also fails sender checks", async () => {
    const { adapter, processed } = await adapterWithChat();
    await deliver(adapter, received({ labels: ["received", "blocked"] }, { event_type: "message.received.unauthenticated" }));
    assert.equal(processed.length, 0);
  });

  it("hands unverified mail to the agent with a warning", async () => {
    const { adapter, processed } = await adapterWithChat();
    await deliver(adapter, received({}, { event_type: "message.received.unauthenticated" }));
    const message = await processed[0]!.message();
    assert.ok(message.text.startsWith(emailTrustNote("unverified")!));
    assert.match(message.text, /Subject: Pricing question\n\nHow much is it\?$/);
  });

  it("hands flagged mail to the agent, offering NO_REPLY, without its attachments", async () => {
    const { adapter, processed } = await adapterWithChat();
    await deliver(adapter, received(
      { attachments: [{ attachment_id: "att_1", filename: "invoice.pdf", content_type: "application/pdf", size: 3 }] },
      { event_type: "message.received.spam" },
    ));
    const message = await processed[0]!.message();
    assert.match(message.text, /answer with exactly NO_REPLY/);
    assert.equal(message.attachments.length, 0);
  });

  it("adds no note to clean mail", () => {
    assert.equal(emailTrustNote("clean"), null);
  });

  it("puts unverified and flagged mail under the lower caps", async () => {
    const seen: string[] = [];
    const { adapter, processed } = await adapterWithChat(
      (sender) => { seen.push(`clean:${sender}`); return null; },
      (sender) => { seen.push(`untrusted:${sender}`); return "sender hourly cap"; },
    );
    await deliver(adapter, received({}, { event_id: "e1" }));
    await deliver(adapter, received({}, { event_id: "e2", event_type: "message.received.unauthenticated" }));
    await deliver(adapter, received({}, { event_id: "e3", event_type: "message.received.spam" }));
    assert.deepEqual(seen, ["clean:taro@example.org", "untrusted:taro@example.org", "untrusted:taro@example.org"]);
    assert.equal(processed.length, 1);
  });

  it("drops automated mail on the untrusted events too", async () => {
    const { adapter, processed } = await adapterWithChat();
    await deliver(adapter, received({ subject: "Out of office" }, { event_type: "message.received.unauthenticated" }));
    assert.equal(processed.length, 0);
  });

  it("drops a redelivered event, deduping on event_id", async () => {
    const { adapter, processed } = await adapterWithChat();
    await deliver(adapter, received());
    await deliver(adapter, received());
    assert.equal(processed.length, 1);
  });

  it("drops automated mail without replying", async () => {
    const { adapter, processed } = await adapterWithChat();
    assert.equal((await deliver(adapter, received({ headers: { "Auto-Submitted": "auto-replied" } }))).status, 200);
    assert.equal(processed.length, 0);
  });

  it("drops mail past the sender cap, silently", async () => {
    const { adapter, processed } = await adapterWithChat(() => "sender hourly cap");
    assert.equal((await deliver(adapter, received())).status, 200);
    assert.equal(processed.length, 0);
  });

  it("ignores mail for another inbox", async () => {
    const { adapter, processed } = await adapterWithChat();
    await deliver(adapter, received({ inbox_id: "other@x" }));
    assert.equal(processed.length, 0);
  });

  it("reads a large body from its signed URL", async (t) => {
    const { adapter, processed } = await adapterWithChat();
    mockFetch(t, (call) => (call.url === "https://cdn/body" ? { body: { extracted_text: "the long email" } } : { status: 404 }));
    await deliver(adapter, received({ text: undefined, extracted_text: undefined, body_url: "https://cdn/body" }));
    assert.match((await processed[0]!.message()).text, /the long email/);
  });

  it("still delivers the message when the body can't be fetched", async (t) => {
    const { adapter, processed } = await adapterWithChat();
    mockFetch(t, () => ({ status: 403 }));
    await deliver(adapter, received({ text: undefined, extracted_text: undefined, body_url: "https://cdn/body" }));
    assert.match((await processed[0]!.message()).text, /This email had no text/);
  });

  it("fetches attachments on demand and skips signature logos", async (t) => {
    const { adapter, processed } = await adapterWithChat();
    const calls = mockFetch(t, (call) =>
      call.url.includes("/attachments/")
        ? { body: { attachment_id: "att_1", size: 3, download_url: "https://cdn/file" } }
        : { bytes: Buffer.from("pdf") },
    );
    await deliver(adapter, received({
      attachments: [
        { attachment_id: "att_1", filename: "brief.pdf", content_type: "application/pdf", size: 3, content_disposition: "attachment" },
        { attachment_id: "att_2", filename: "logo.png", content_type: "image/png", size: 2000, content_disposition: "inline", content_id: "logo" },
      ],
    }));
    const message = await processed[0]!.message();
    assert.equal(message.attachments.length, 1);
    assert.equal(message.attachments[0]!.name, "brief.pdf");
    assert.equal((await message.attachments[0]!.fetchData!()).toString(), "pdf");
    assert.ok(calls[0]!.url.includes(encodeURIComponent("<abc@mail.example.org>")));
    assert.equal(calls[0]!.headers.authorization, "Bearer am_test");
  });
});

describe("EmailAdapter replies", () => {
  const threadId = `email:${encodeURIComponent(INBOX)}:thd_1`;

  it("answers the sender's From, never a forged Reply-To, with plain text", async (t) => {
    const { adapter } = await adapterWithChat();
    await deliver(adapter, received({ reply_to: ["victim@example.net"] }));
    const calls = mockFetch(t, () => ({ body: { message_id: "<sent@x>", thread_id: "thd_1" } }));
    const sent = await adapter.postMessage(threadId, { markdown: "**Hello** there" });
    assert.equal(sent.id, "<sent@x>");
    assert.ok(calls[0]!.url.endsWith(`/v0/inboxes/${encodeURIComponent(INBOX)}/messages/${encodeURIComponent("<abc@mail.example.org>")}/reply`));
    assert.deepEqual(calls[0]!.body, { to: ["taro@example.org"], text: "Hello there" });
    assert.match(calls[0]!.headers["idempotency-key"]!, /^[0-9a-f]{64}$/);
  });

  it("sends nothing when the agent answers NO_REPLY", async (t) => {
    const { adapter } = await adapterWithChat();
    await deliver(adapter, received({}, { event_type: "message.received.spam" }));
    const calls = mockFetch(t, () => ({ body: {} }));
    for (const reply of ["NO_REPLY", " NO_REPLY\n", "`NO_REPLY`"]) await adapter.postMessage(threadId, reply);
    assert.equal(calls.length, 0);
    await adapter.postMessage(threadId, "Please reply NO_REPLY to stop");
    assert.equal(calls.length, 1);
  });

  it("can't send anything with no inbound email to answer", async (t) => {
    const { adapter } = await adapterWithChat();
    const calls = mockFetch(t, () => ({ body: {} }));
    await assert.rejects(adapter.postMessage(threadId, "hello"), /no message to reply to/);
    assert.equal(calls.length, 0);
  });

  it("retries a busy API with the same key, so one email goes out", async (t) => {
    const { adapter } = await adapterWithChat();
    await deliver(adapter, received());
    let attempts = 0;
    const calls = mockFetch(t, () => {
      attempts += 1;
      return attempts === 1
        ? { status: 429, body: { code: "rate_limit_exceeded", message: "slow down" }, headers: { "retry-after": "0" } }
        : { body: { message_id: "<sent@x>" } };
    });
    await adapter.postMessage(threadId, "hello");
    assert.equal(calls.length, 2);
    assert.equal(calls[0]!.headers["idempotency-key"], calls[1]!.headers["idempotency-key"]);
  });

  it("doesn't retry what AgentMail rejected", async (t) => {
    const { adapter } = await adapterWithChat();
    await deliver(adapter, received());
    const calls = mockFetch(t, () => ({ status: 403, body: { code: "message_rejected", message: "blocked" } }));
    await assert.rejects(adapter.postMessage(threadId, "hello"), /blocked/);
    assert.equal(calls.length, 1);
  });

  it("refuses to edit, and treats reactions and typing as no-ops", async () => {
    const { adapter } = await adapterWithChat();
    await assert.rejects(adapter.editMessage(), /does not support editing/);
    await adapter.addReaction();
    await adapter.startTyping();
  });
});
