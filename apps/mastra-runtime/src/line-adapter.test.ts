import { createHmac } from "node:crypto";
import assert from "node:assert/strict";
import { readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, type TestContext } from "node:test";

import { channelTurnEnded } from "./channel-turn-end.js";
import {
  chunkLineText,
  createLineAdapter,
  groupLogText,
  holdLineRepliesPerTurn,
  isLineGroupChatId,
  lineSecretKeys,
  mentionsSelf,
  packLineMessages,
  renderMarkdownForLine,
  verifyLineSignature,
  withoutSelfMention,
} from "./line-adapter.js";
import { createFileLineGroupLog, lineGroupLogFile } from "./line-group-log.js";

describe("verifyLineSignature", () => {
  const secret = "test-channel-secret";
  const body = JSON.stringify({ events: [{ type: "message" }] });
  const sign = (payload: string, key: string) =>
    createHmac("sha256", key).update(payload, "utf8").digest("base64");

  it("accepts the HMAC LINE would compute over the raw body", () => {
    assert.equal(verifyLineSignature(body, sign(body, secret), secret), true);
  });

  it("rejects a signature made with a different secret", () => {
    assert.equal(verifyLineSignature(body, sign(body, "other-secret"), secret), false);
  });

  it("rejects a signature over a tampered body", () => {
    const tampered = body.replace("message", "follow");
    assert.equal(verifyLineSignature(tampered, sign(body, secret), secret), false);
  });

  it("rejects garbage that is not base64 HMAC-shaped", () => {
    assert.equal(verifyLineSignature(body, "not-a-signature", secret), false);
    assert.equal(verifyLineSignature(body, "", secret), false);
  });
});

describe("chunkLineText", () => {
  it("passes short text through as one chunk", () => {
    assert.deepEqual(chunkLineText("hello"), ["hello"]);
  });

  it("returns no chunks for whitespace-only text", () => {
    assert.deepEqual(chunkLineText("   \n  "), []);
  });

  it("splits text over the limit into <=limit chunks that reassemble", () => {
    const text = Array.from({ length: 400 }, (_, i) => `line ${i} of the answer`).join("\n");
    const chunks = chunkLineText(text, 500);
    assert.ok(chunks.length > 1);
    for (const chunk of chunks) assert.ok(chunk.length <= 500);
    // Nothing lost: every source line survives in order.
    assert.equal(chunks.join("\n"), text);
  });

  it("prefers newline boundaries over mid-line cuts", () => {
    const text = `${"a".repeat(300)}\n${"b".repeat(300)}`;
    const chunks = chunkLineText(text, 500);
    assert.deepEqual(chunks, ["a".repeat(300), "b".repeat(300)]);
  });

  it("hard-splits a single overlong line", () => {
    const text = "x".repeat(1200);
    const chunks = chunkLineText(text, 500);
    assert.deepEqual(
      chunks.map((chunk) => chunk.length),
      [500, 500, 200],
    );
  });
});

describe("renderMarkdownForLine", () => {
  it("strips inline formatting to plain text", () => {
    const out = renderMarkdownForLine("Hello **bold** and _italic_ and [link](https://example.com).");
    assert.ok(!out.includes("**"));
    assert.ok(!out.includes("]("));
    assert.ok(out.includes("bold"));
    assert.ok(out.includes("link"));
  });

  it("keeps code block contents verbatim", () => {
    const out = renderMarkdownForLine("Before\n\n```ts\nconst x = 1;\n```\n\nAfter");
    assert.ok(out.includes("const x = 1;"));
    assert.ok(!out.includes("```"));
  });

  it("renders tables as ASCII blocks", () => {
    const out = renderMarkdownForLine("| a | b |\n| - | - |\n| 1 | 2 |");
    // tableToAscii output keeps the cell values on a bordered grid.
    assert.ok(out.includes("a"));
    assert.ok(out.includes("1"));
    assert.ok(/[|+-]/.test(out));
  });
});

describe("lineSecretKeys", () => {
  it("upper-cases the slug and collapses non-alphanumerics", () => {
    assert.deepEqual(lineSecretKeys("my-agent-2"), {
      channelSecret: "LINE_CHANNEL_SECRET__MY_AGENT_2",
      accessToken: "LINE_CHANNEL_ACCESS_TOKEN__MY_AGENT_2",
    });
  });
});

describe("loading animation", () => {
  function setup(t: TestContext) {
    process.env.LINE_CHANNEL_SECRET__TYPING = "secret";
    process.env.LINE_CHANNEL_ACCESS_TOKEN__TYPING = "token";
    const calls: Array<{ url: string; body: unknown }> = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
      return new Response("{}", { status: 202 });
    }) as typeof fetch;
    t.after(() => {
      globalThis.fetch = originalFetch;
      delete process.env.LINE_CHANNEL_SECRET__TYPING;
      delete process.env.LINE_CHANNEL_ACCESS_TOKEN__TYPING;
    });
    const adapter = createLineAdapter({
      agentSlug: "typing",
      envKeys: {
        channelSecret: "LINE_CHANNEL_SECRET__TYPING",
        accessToken: "LINE_CHANNEL_ACCESS_TOKEN__TYPING",
      },
      userName: "Typing",
    });
    return { calls, thread: adapter.encodeThreadId({ chatId: "U1" }), adapter };
  }

  it("shows while the agent works", async (t) => {
    const { adapter, calls, thread } = setup(t);
    await adapter.startTyping(thread);
    await adapter.startTyping(thread, "Working...");
    assert.equal(calls.length, 2);
    assert.equal(calls[0]?.url, "https://api.line.me/v2/bot/chat/loading/start");
    assert.deepEqual(calls[0]?.body, { chatId: "U1", loadingSeconds: 60 });
  });

  it("doesn't start again when a run ends: core's empty status means clear, and the reply has already cleared it", async (t) => {
    const { adapter, calls, thread } = setup(t);
    await adapter.startTyping(thread, "");
    assert.equal(calls.length, 0);
  });
});

describe("follower roster", () => {
  // The roster is what makes outbound `line_push` possible: without a record
  // of who this Official Account has met, an agent has nobody to address.
  const SECRET = "roster-channel-secret";

  type Recorded = {
    agentSlug: string;
    lineUserId: string;
    displayName?: string | null;
    event: string;
  };

  async function deliver(
    t: TestContext,
    events: unknown[],
    options?: { profileName?: string | null },
  ): Promise<Recorded[]> {
    process.env.LINE_CHANNEL_SECRET__ROSTER = SECRET;
    process.env.LINE_CHANNEL_ACCESS_TOKEN__ROSTER = "roster-token";
    const originalFetch = globalThis.fetch;
    // Only the profile lookup should ever hit the network here.
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ displayName: options?.profileName ?? "Aoi" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })) as typeof fetch;
    t.after(() => {
      globalThis.fetch = originalFetch;
      delete process.env.LINE_CHANNEL_SECRET__ROSTER;
      delete process.env.LINE_CHANNEL_ACCESS_TOKEN__ROSTER;
    });

    const recorded: Recorded[] = [];
    const adapter = createLineAdapter({
      agentSlug: "roster",
      envKeys: {
        channelSecret: "LINE_CHANNEL_SECRET__ROSTER",
        accessToken: "LINE_CHANNEL_ACCESS_TOKEN__ROSTER",
      },
      userName: "Roster",
      recordFollower: async (observation) => {
        recorded.push(observation);
      },
    });

    const body = JSON.stringify({ events });
    const signature = createHmac("sha256", SECRET).update(body, "utf8").digest("base64");
    const pending: Promise<unknown>[] = [];
    const response = await adapter.handleWebhook(
      new Request("https://runtime.test/webhook", {
        method: "POST",
        headers: { "x-line-signature": signature },
        body,
      }),
      { waitUntil: (task) => void pending.push(task) },
    );
    assert.equal(response.status, 200);
    await Promise.all(pending);
    return recorded;
  }

  it("records someone adding the Official Account, an event nothing else consumes", async (t) => {
    const recorded = await deliver(t, [
      { type: "follow", webhookEventId: "e1", source: { type: "user", userId: "U1" } },
    ]);
    assert.deepEqual(recorded, [
      { agentSlug: "roster", lineUserId: "U1", displayName: "Aoi", event: "follow" },
    ]);
  });

  it("records an inbound message, so people who never got a follow event still land in the roster", async (t) => {
    const recorded = await deliver(
      t,
      [
        {
          type: "message",
          webhookEventId: "e2",
          source: { type: "user", userId: "U2" },
          message: { id: "m1", type: "text", text: "hello" },
        },
      ],
      { profileName: "Ren" },
    );
    assert.deepEqual(recorded, [
      { agentSlug: "roster", lineUserId: "U2", displayName: "Ren", event: "message" },
    ]);
  });

  it("records an unfollow without a profile lookup", async (t) => {
    // The user is gone, so their profile is unreadable — the name already on
    // the row is the better record.
    const recorded = await deliver(t, [
      { type: "unfollow", webhookEventId: "e3", source: { type: "user", userId: "U3" } },
    ]);
    assert.deepEqual(recorded, [
      { agentSlug: "roster", lineUserId: "U3", displayName: null, event: "unfollow" },
    ]);
  });

  it("ignores group and room sources", async (t) => {
    // The roster is people who added the account; a group isn't one of them.
    const recorded = await deliver(t, [
      { type: "message", webhookEventId: "e4", source: { type: "group", groupId: "G1" } },
      { type: "join", webhookEventId: "e5", source: { type: "room", roomId: "R1" } },
    ]);
    assert.deepEqual(recorded, []);
  });

  it("records a redelivered event once", async (t) => {
    // LINE retries webhooks it did not get a fast 200 for.
    const event = { type: "follow", webhookEventId: "e6", source: { type: "user", userId: "U6" } };
    const recorded = await deliver(t, [event, event]);
    assert.equal(recorded.length, 1);
  });

  it("ignores event types that say nothing about the roster", async (t) => {
    const recorded = await deliver(t, [
      { type: "postback", webhookEventId: "e7", source: { type: "user", userId: "U7" } },
    ]);
    assert.deepEqual(recorded, []);
  });
});

describe("hydrateInboundAttachments", () => {
  it("saves inbound media to the workspace and pre-resolves fetchData", async (t) => {
    const root = await import("node:fs/promises").then((fs) =>
      fs.mkdtemp(join(tmpdir(), "line-hydrate-")),
    );
    t.after(() => rmSync(root, { recursive: true, force: true }));
    process.env.MASTRA_ROOT = root;
    // saveInboundFile → loadEnv() validates these even though the hydrator
    // only consumes `root`.
    process.env.TENANT_ID ??= "test-tenant";
    process.env.FUNFO_GATEWAY_SECRET ??= "test-secret";
    process.env.LINE_CHANNEL_ACCESS_TOKEN__TEST = "token";
    process.env.LINE_CHANNEL_SECRET__TEST = "secret";
    // No control plane in this test: the durable-copy upload must not engage.
    withoutControlPlane(t);

    const bytes = Buffer.from("jpeg-bytes");
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(bytes, {
        status: 200,
        headers: { "content-type": "image/jpeg" },
      })) as typeof fetch;
    t.after(() => {
      globalThis.fetch = originalFetch;
      delete process.env.MASTRA_ROOT;
    });

    const adapter = createLineAdapter({
      agentSlug: "test",
      envKeys: {
        channelSecret: "LINE_CHANNEL_SECRET__TEST",
        accessToken: "LINE_CHANNEL_ACCESS_TOKEN__TEST",
      },
      userName: "Test",
    });
    type TestAttachment = {
      type: "image";
      mimeType?: string;
      name?: string;
      fetchMetadata?: { messageId?: string };
      fetchData?: () => Promise<Buffer>;
    };
    const message = {
      id: "m1",
      text: "",
      attachments: [
        {
          type: "image",
          fetchMetadata: { messageId: "m1" },
          fetchData: () => Promise.reject(new Error("lazy fetch should be replaced")),
        },
      ] as TestAttachment[],
    };
    await adapter.hydrateInboundAttachments(message);

    const att = message.attachments[0]!;
    assert.equal(att.mimeType, "image/jpeg");
    assert.deepEqual(await att.fetchData!(), bytes);
    assert.match(message.text, /original file saved to workspace path: line-inbound\/m1\/image\.jpg/);
    const saved = readFileSync(join(root, "agents", "test", "line-inbound", "m1", "image.jpg"));
    assert.deepEqual(saved, bytes);
  });
});

/** Pin the control-plane URL OFF so `uploadChannelMedia` short-circuits. */
function withoutControlPlane(t: TestContext): void {
  const priorApp = process.env.APP_URL;
  const priorAudit = process.env.FUNFO_AUDIT_INGEST_URL;
  delete process.env.APP_URL;
  delete process.env.FUNFO_AUDIT_INGEST_URL;
  t.after(() => {
    if (priorApp !== undefined) process.env.APP_URL = priorApp;
    if (priorAudit !== undefined) process.env.FUNFO_AUDIT_INGEST_URL = priorAudit;
  });
}

describe("channel-media offload", () => {
  type FetchCall = { url: string; init?: RequestInit };

  /**
   * Env + fetch harness: a fake control plane at cp.test (mint + R2 PUT), the
   * LINE APIs, and a recorder of every request. `mint` shapes the mint
   * response so tests can drop `publicPath` or fail the lane.
   */
  function setup(
    t: TestContext,
    mint: {
      mediaPath: string;
      publicPath: string | null;
      objectId?: string;
      modelUrl?: string | null;
    },
  ): FetchCall[] {
    process.env.TENANT_ID ??= "test-tenant";
    process.env.FUNFO_GATEWAY_SECRET ??= "test-secret";
    process.env.LINE_CHANNEL_ACCESS_TOKEN__TEST = "token";
    process.env.LINE_CHANNEL_SECRET__TEST = "secret";
    const priorApp = process.env.APP_URL;
    process.env.APP_URL = "https://cp.test";
    const calls: FetchCall[] = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: Request | URL | string, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      calls.push({ url, init });
      if (url === "https://cp.test/api/runtime/channel-media") {
        return new Response(
          JSON.stringify({ uploadUrl: "https://bucket.test/put", ...mint }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url === "https://bucket.test/put") return new Response(null, { status: 200 });
      if (url === "https://cp.test/api/runtime/drive/finalize") {
        return new Response(JSON.stringify({ object: { id: mint.objectId } }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.startsWith("https://api.line.me/v2/bot/message/")) {
        return new Response(JSON.stringify({ sentMessages: [{ id: "sent-1" }] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.startsWith("https://api-data.line.me/")) {
        return new Response(Buffer.from("jpeg-bytes"), {
          status: 200,
          headers: { "content-type": "image/jpeg" },
        });
      }
      return new Response("unexpected", { status: 500 });
    }) as typeof fetch;
    t.after(() => {
      globalThis.fetch = originalFetch;
      if (priorApp !== undefined) process.env.APP_URL = priorApp;
      else delete process.env.APP_URL;
    });
    return calls;
  }

  function makeAdapter() {
    return createLineAdapter({
      agentSlug: "test",
      envKeys: {
        channelSecret: "LINE_CHANNEL_SECRET__TEST",
        accessToken: "LINE_CHANNEL_ACCESS_TOKEN__TEST",
      },
      userName: "Test",
    });
  }

  function pushedMessages(calls: FetchCall[]): unknown[] {
    return calls
      .filter((c) => c.url === "https://api.line.me/v2/bot/message/push")
      .flatMap((c) => (JSON.parse(String(c.init?.body)) as { messages: unknown[] }).messages);
  }

  it("registers inbound media in Drive and notes the Drive link", async (t) => {
    const root = await import("node:fs/promises").then((fs) =>
      fs.mkdtemp(join(tmpdir(), "line-media-")),
    );
    t.after(() => rmSync(root, { recursive: true, force: true }));
    process.env.MASTRA_ROOT = root;
    t.after(() => {
      delete process.env.MASTRA_ROOT;
    });
    const calls = setup(t, {
      mediaPath: "/api/drive/objects/obj-1/preview",
      publicPath: null,
      objectId: "obj-1",
    });

    const message = {
      id: "m1",
      text: "",
      author: { userId: "U1" },
      attachments: [{ type: "image" as const, fetchMetadata: { messageId: "m1" } }],
    };
    await makeAdapter().hydrateInboundAttachments(message);

    assert.match(message.text, /original file saved to workspace path: line-inbound\/m1\/image\.jpg/);
    assert.match(
      message.text,
      /saved to Drive \(agent computer sign-in required\): https:\/\/cp\.test\/api\/drive\/objects\/obj-1\/preview\]/,
    );
    // The mint carries the Drive registration: channel, agent, and the LINE
    // sender id the control plane maps to the paired member.
    const mint = calls.find((c) => c.url === "https://cp.test/api/runtime/channel-media");
    const mintBody = JSON.parse(String(mint?.init?.body)) as {
      drive?: { channel?: string; agentSlug?: string; lineUserId?: string; filename?: string };
    };
    assert.equal(mintBody.drive?.channel, "line");
    assert.equal(mintBody.drive?.agentSlug, "test");
    assert.equal(mintBody.drive?.lineUserId, "U1");
    assert.equal(mintBody.drive?.filename, "image.jpg");
    // Bytes PUT to the minted URL, then the row flipped ready.
    assert.ok(calls.some((c) => c.url === "https://bucket.test/put"));
    const finalize = calls.find((c) => c.url === "https://cp.test/api/runtime/drive/finalize");
    assert.deepEqual(JSON.parse(String(finalize?.init?.body)), {
      tenantId: process.env.TENANT_ID,
      objectId: "obj-1",
    });
  });

  it("hands the model the Drive copy by URL when the mint signs one", async (t) => {
    const root = await import("node:fs/promises").then((fs) =>
      fs.mkdtemp(join(tmpdir(), "line-media-")),
    );
    t.after(() => rmSync(root, { recursive: true, force: true }));
    process.env.MASTRA_ROOT = root;
    t.after(() => {
      delete process.env.MASTRA_ROOT;
    });
    const modelUrl = "https://cp.test/api/attachments/obj-1?exp=1&u=owner&t=tenant&sig=s";
    setup(t, {
      mediaPath: "/api/drive/objects/obj-1/preview",
      publicPath: null,
      objectId: "obj-1",
      modelUrl,
    });

    const attachment = {
      type: "image" as const,
      fetchMetadata: { messageId: "m1" },
      fetchData: () => Promise.resolve(Buffer.from("adapter-lazy")),
    };
    const message = { id: "m1", text: "", author: { userId: "U1" }, attachments: [attachment] };
    await makeAdapter().hydrateInboundAttachments(message);

    assert.equal(message.attachments.length, 1, "stays in the list, as a URL part");
    const hydrated = message.attachments[0] as {
      url?: string;
      mimeType?: string;
      fetchData?: unknown;
    };
    assert.equal(hydrated.url, modelUrl);
    assert.equal(hydrated.mimeType, "image/jpeg");
    assert.equal(hydrated.fetchData, undefined, "core would base64 fetchData in preference to url");
    assert.match(message.text, /original file saved to workspace path: line-inbound\/m1\/image\.jpg/);
    assert.match(message.text, /saved to Drive \(agent computer sign-in required\)/);
    assert.doesNotMatch(message.text, /reduced resolution|too large to show/);
    // The workspace copy is still the original.
    assert.deepEqual(
      readFileSync(join(root, "agents", "test", "line-inbound", "m1", "image.jpg")),
      Buffer.from("jpeg-bytes"),
    );
  });

  it("degrades to the row-less durable link when the mint returns no objectId", async (t) => {
    const root = await import("node:fs/promises").then((fs) =>
      fs.mkdtemp(join(tmpdir(), "line-media-")),
    );
    t.after(() => rmSync(root, { recursive: true, force: true }));
    process.env.MASTRA_ROOT = root;
    t.after(() => {
      delete process.env.MASTRA_ROOT;
    });
    const calls = setup(t, { mediaPath: "/api/channel-media/t1/2026-08/u1.jpg", publicPath: null });

    const message = {
      id: "m1",
      text: "",
      attachments: [{ type: "image" as const, fetchMetadata: { messageId: "m1" } }],
    };
    await makeAdapter().hydrateInboundAttachments(message);

    assert.match(
      message.text,
      /durable link \(agent computer sign-in required\): https:\/\/cp\.test\/api\/channel-media\/t1\/2026-08\/u1\.jpg\]/,
    );
    assert.ok(calls.some((c) => c.url === "https://bucket.test/put"));
    // No Drive row to finalize.
    assert.ok(!calls.some((c) => c.url === "https://cp.test/api/runtime/drive/finalize"));
  });

  it("delivers outbound images as LINE image messages via the public URL", async (t) => {
    const calls = setup(t, {
      mediaPath: "/api/channel-media/t1/2026-08/u1.png",
      publicPath: "/api/channel-media/t1/2026-08/u1.png?exp=1&sig=s",
    });
    const adapter = makeAdapter();
    await adapter.postMessage("line:U1", {
      markdown: "here is the chart",
      files: [{ data: Buffer.from("png-bytes"), filename: "chart.png", mimeType: "image/png" }],
    } as unknown as Parameters<typeof adapter.postMessage>[1]);

    const publicUrl = "https://cp.test/api/channel-media/t1/2026-08/u1.png?exp=1&sig=s";
    assert.deepEqual(pushedMessages(calls), [
      { type: "image", originalContentUrl: publicUrl, previewImageUrl: publicUrl },
      { type: "text", text: "here is the chart" },
    ]);
  });

  it("sends non-image outbound files as a download link, no blank bubble", async (t) => {
    const calls = setup(t, {
      mediaPath: "/api/channel-media/t1/2026-08/u1.pdf",
      publicPath: "/api/channel-media/t1/2026-08/u1.pdf?exp=1&sig=s",
    });
    const adapter = makeAdapter();
    await adapter.postMessage("line:U1", {
      markdown: " ",
      files: [{ data: Buffer.from("pdf-bytes"), filename: "report.pdf", mimeType: "application/pdf" }],
    } as unknown as Parameters<typeof adapter.postMessage>[1]);

    assert.deepEqual(pushedMessages(calls), [
      {
        type: "text",
        text: "📎 report.pdf\nhttps://cp.test/api/channel-media/t1/2026-08/u1.pdf?exp=1&sig=s",
      },
    ]);
  });

  it("throws when a media-only post delivers nothing", async (t) => {
    setup(t, { mediaPath: "/api/channel-media/t1/2026-08/u1.png", publicPath: null });
    const adapter = makeAdapter();
    // publicPath null (secret unset upstream) → image undeliverable; no text.
    await assert.rejects(
      adapter.postMessage("line:U1", {
        markdown: " ",
        files: [{ data: Buffer.from("png-bytes"), filename: "chart.png", mimeType: "image/png" }],
      } as unknown as Parameters<typeof adapter.postMessage>[1]),
      /none could be sent/,
    );
  });
});

describe("reply window", () => {
  // A reply is free and a push is counted, so how long a reply token is used
  // decides what an answer costs. LINE accepts it for about a minute.
  function setup(t: TestContext): string[] {
    process.env.LINE_CHANNEL_ACCESS_TOKEN__TEST = "token";
    const urls: string[] = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: Request | URL | string) => {
      const url = input instanceof Request ? input.url : String(input);
      urls.push(url);
      return new Response(JSON.stringify({ sentMessages: [{ id: "sent-1" }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;
    t.after(() => {
      globalThis.fetch = originalFetch;
    });
    return urls;
  }

  function adapterWithToken(ageMs: number) {
    const adapter = createLineAdapter({
      agentSlug: "test",
      envKeys: {
        channelSecret: "LINE_CHANNEL_SECRET__TEST",
        accessToken: "LINE_CHANNEL_ACCESS_TOKEN__TEST",
      },
      userName: "Test",
    });
    (adapter as unknown as { replyTokens: Map<string, unknown> }).replyTokens.set("U1", {
      token: "reply-token",
      receivedAt: Date.now() - ageMs,
      used: false,
    });
    return adapter;
  }

  it("replies for free to an answer that took 40 seconds", async (t) => {
    const urls = setup(t);
    await adapterWithToken(40_000).postMessage("line:U1", "hello");
    assert.deepEqual(
      urls.filter((url) => url.includes("/v2/bot/message/")),
      ["https://api.line.me/v2/bot/message/reply"],
    );
  });

  it("pushes once the token is close to LINE's one-minute limit", async (t) => {
    const urls = setup(t);
    await adapterWithToken(55_000).postMessage("line:U1", "hello");
    assert.ok(urls.includes("https://api.line.me/v2/bot/message/push"));
    assert.ok(!urls.includes("https://api.line.me/v2/bot/message/reply"));
  });
});

describe("unsend", () => {
  const SECRET = "unsend-channel-secret";

  async function deliver(t: TestContext, events: unknown[]) {
    process.env.LINE_CHANNEL_SECRET__UNSEND = SECRET;
    process.env.LINE_CHANNEL_ACCESS_TOKEN__UNSEND = "unsend-token";
    t.after(() => {
      delete process.env.LINE_CHANNEL_SECRET__UNSEND;
      delete process.env.LINE_CHANNEL_ACCESS_TOKEN__UNSEND;
    });
    const forgotten: Array<{ chatId: string; messageId: string; unsentAt: number }> = [];
    const adapter = createLineAdapter({
      agentSlug: "unsend",
      envKeys: {
        channelSecret: "LINE_CHANNEL_SECRET__UNSEND",
        accessToken: "LINE_CHANNEL_ACCESS_TOKEN__UNSEND",
      },
      userName: "Unsend",
      forgetUnsent: async (input) => void forgotten.push(input),
    });
    const body = JSON.stringify({ events });
    const signature = createHmac("sha256", SECRET).update(body, "utf8").digest("base64");
    const pending: Promise<unknown>[] = [];
    const response = await adapter.handleWebhook(
      new Request("https://runtime.test/webhook", {
        method: "POST",
        headers: { "x-line-signature": signature },
        body,
      }),
      { waitUntil: (task) => void pending.push(task) },
    );
    assert.equal(response.status, 200);
    await Promise.all(pending);
    return forgotten;
  }

  it("hands an unsent message to be forgotten, off the ack path", async (t) => {
    const forgotten = await deliver(t, [
      {
        type: "unsend",
        webhookEventId: "ev-unsend-1",
        timestamp: 1_762_560_000_000,
        source: { type: "user", userId: "U1" },
        unsend: { messageId: "325708" },
      },
    ]);
    assert.deepEqual(forgotten, [{ chatId: "U1", messageId: "325708", unsentAt: 1_762_560_000_000 }]);
  });

  it("ignores an unsend from a group while group replies are off: nothing was kept", async (t) => {
    const forgotten = await deliver(t, [
      {
        type: "unsend",
        webhookEventId: "ev-unsend-2",
        timestamp: 1,
        source: { type: "group", groupId: "G1", userId: "U1" },
        unsend: { messageId: "325709" },
      },
    ]);
    assert.deepEqual(forgotten, []);
  });
});

describe("postbacks and reply extras", () => {
  const SECRET = "postback-channel-secret";

  function makeAdapter() {
    process.env.LINE_CHANNEL_SECRET__POSTBACK = SECRET;
    process.env.LINE_CHANNEL_ACCESS_TOKEN__POSTBACK = "postback-token";
    return createLineAdapter({
      agentSlug: "postback",
      envKeys: {
        channelSecret: "LINE_CHANNEL_SECRET__POSTBACK",
        accessToken: "LINE_CHANNEL_ACCESS_TOKEN__POSTBACK",
      },
      userName: "Postback",
    });
  }

  async function deliver(t: TestContext, events: unknown[]) {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ displayName: "Aoi" }), { status: 200 })) as typeof fetch;
    t.after(() => {
      globalThis.fetch = originalFetch;
      delete process.env.LINE_CHANNEL_SECRET__POSTBACK;
      delete process.env.LINE_CHANNEL_ACCESS_TOKEN__POSTBACK;
    });
    const adapter = makeAdapter();
    const handled: Array<{ threadId: string; text: string; id: string }> = [];
    await adapter.initialize({
      processMessage: async (_adapter: unknown, threadId: string, factory: () => Promise<{ text: string; id: string }>) => {
        const message = await factory();
        handled.push({ threadId, text: message.text, id: message.id });
      },
    } as never);
    const body = JSON.stringify({ events });
    const signature = createHmac("sha256", SECRET).update(body, "utf8").digest("base64");
    const response = await adapter.handleWebhook(
      new Request("https://runtime.test/webhook", {
        method: "POST",
        headers: { "x-line-signature": signature },
        body,
      }),
    );
    assert.equal(response.status, 200);
    return { adapter, handled };
  }

  it("hands a button tap to the agent as a message it can read", async (t) => {
    const { handled } = await deliver(t, [
      {
        type: "postback",
        webhookEventId: "ev-pb-1",
        replyToken: "rt-pb",
        timestamp: 1,
        source: { type: "user", userId: "U1" },
        postback: { data: "booking", params: { date: "2026-11-20" } },
      },
    ]);
    assert.deepEqual(handled, [{ threadId: "line:U1", text: "[Picked: 2026-11-20 for booking]", id: "ev-pb-1" }]);
  });

  it("leaves rich menu tab switches to LINE", async (t) => {
    const { handled } = await deliver(t, [
      {
        type: "postback",
        webhookEventId: "ev-pb-2",
        timestamp: 1,
        source: { type: "user", userId: "U1" },
        postback: { data: "tab", params: { newRichMenuAliasId: "tab-2", status: "SUCCESS" } },
      },
    ]);
    assert.deepEqual(handled, []);
  });

  it("sends queued buttons and a card with the reply, buttons on the last message", async (t) => {
    const { queueReplyExtras } = await import("./line-reply-extras.js");
    const sent: Array<{ url: string; body: { messages: Array<Record<string, unknown>> } }> = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: Request | URL | string, init?: RequestInit) => {
      sent.push({ url: String(input), body: JSON.parse(String(init?.body)) });
      return new Response(JSON.stringify({ sentMessages: [{ id: "s1" }] }), { status: 200 });
    }) as typeof fetch;
    t.after(() => {
      globalThis.fetch = originalFetch;
      delete process.env.LINE_CHANNEL_SECRET__POSTBACK;
      delete process.env.LINE_CHANNEL_ACCESS_TOKEN__POSTBACK;
    });
    const adapter = makeAdapter();
    (adapter as unknown as { replyTokens: Map<string, unknown> }).replyTokens.set("U9", {
      token: "rt",
      receivedAt: Date.now(),
      used: false,
    });
    queueReplyExtras("postback", "line:U9", {
      messages: [{ type: "flex", altText: "Plan", contents: { type: "bubble" } }],
      buttons: [{ label: "Yes" }, { label: "No" }],
    });
    await adapter.postMessage("line:U9", "Which plan?");
    assert.equal(sent.length, 1);
    assert.equal(sent[0]!.url, "https://api.line.me/v2/bot/message/reply");
    const messages = sent[0]!.body.messages;
    assert.deepEqual(messages.map((m) => m.type), ["text", "flex"]);
    assert.equal("quickReply" in messages[0]!, false);
    assert.equal((messages[1]!.quickReply as { items: unknown[] }).items.length, 2);
    // Used once: the next post carries nothing extra.
    await adapter.postMessage("line:U9", "Anything else?");
    assert.equal("quickReply" in sent[1]!.body.messages[0]!, false);
  });
});

describe("one reply per turn", () => {
  // Core posts at every step of a turn. Only one reply per message is free,
  // so everything a turn says is held and goes out together when it ends.
  type Sent = { url: string; body: { replyToken?: string; messages: Array<Record<string, unknown>> } };

  function setup(t: TestContext): Sent[] {
    process.env.LINE_CHANNEL_ACCESS_TOKEN__HOLD = "token";
    const sent: Sent[] = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: Request | URL | string, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("/v2/bot/message/")) sent.push({ url, body: JSON.parse(String(init?.body)) });
      return new Response(JSON.stringify({ sentMessages: [{ id: "sent-1" }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;
    t.mock.timers.enable({ apis: ["setTimeout"] });
    t.after(() => {
      globalThis.fetch = originalFetch;
      delete process.env.LINE_CHANNEL_ACCESS_TOKEN__HOLD;
    });
    return sent;
  }

  function adapterWithToken(user: string, ageMs = 0, token = "reply-token") {
    const adapter = createLineAdapter({
      agentSlug: "hold",
      envKeys: { channelSecret: "LINE_CHANNEL_SECRET__HOLD", accessToken: "LINE_CHANNEL_ACCESS_TOKEN__HOLD" },
      userName: "Hold",
    });
    giveToken(adapter, user, ageMs, token);
    return adapter;
  }

  function giveToken(adapter: ReturnType<typeof createLineAdapter>, user: string, ageMs: number, token: string) {
    (adapter as unknown as { replyTokens: Map<string, unknown> }).replyTokens.set(user, {
      token,
      receivedAt: Date.now() - ageMs,
      used: false,
    });
  }

  /** Let the send started by a timer finish (fetch and its callbacks). */
  async function settled() {
    for (let i = 0; i < 10; i++) await new Promise((resolve) => setImmediate(resolve));
  }

  const texts = (entry: Sent | undefined) => entry?.body.messages.map((m) => m.text);

  it("sends what a turn says before and after a tool as one free reply", async (t) => {
    const sent = setup(t);
    const adapter = adapterWithToken("U1");
    adapter.holdReplies("line:U1", "hold-m1");
    await adapter.postMessage("line:U1", "One moment, let me check.");
    await adapter.postMessage("line:U1", "You can come at 3pm.");
    assert.equal(sent.length, 0, "nothing goes out while the turn runs");

    channelTurnEnded("hold", "line", "hold-m1", true);
    t.mock.timers.tick(1_499);
    await settled();
    assert.equal(sent.length, 0, "waits a moment for the turn's last post");
    t.mock.timers.tick(1);
    await settled();

    assert.equal(sent.length, 1);
    assert.equal(sent[0]!.url, "https://api.line.me/v2/bot/message/reply");
    assert.deepEqual(texts(sent[0]), ["One moment, let me check.", "You can come at 3pm."]);
  });

  it("drops what a failed turn had written, and sends what the second run writes", async (t) => {
    const sent = setup(t);
    const adapter = adapterWithToken("U20");
    adapter.holdReplies("line:U20", "hold-m20");
    await adapter.postMessage("line:U20", "まず、プリンターの");
    // The turn failed: half an answer must not go out (line-turn-failure.ts).
    adapter.dropHeld("line:U20");
    channelTurnEnded("hold", "line", "hold-m20", false);
    t.mock.timers.tick(1_500);
    await settled();
    assert.equal(sent.length, 0);
    assert.equal(adapter.sentSince("line:U20", 0), false);

    // The second run reports under the same message, and its reply is the free one.
    adapter.holdReplies("line:U20", "hold-m20");
    await adapter.postMessage("line:U20", "プリンターの電源を入れ直してください。");
    channelTurnEnded("hold", "line", "hold-m20", true);
    t.mock.timers.tick(1_500);
    await settled();
    assert.equal(sent.length, 1);
    assert.equal(sent[0]!.url, "https://api.line.me/v2/bot/message/reply");
    assert.deepEqual(texts(sent[0]), ["プリンターの電源を入れ直してください。"]);
    assert.equal(adapter.sentSince("line:U20", 0), true);
    assert.equal(adapter.withStaff("line:U20"), false);
  });

  it("drops the words written before the customer wrote again, keeps the pictures, and sends the new reply", async (t) => {
    const sent = setup(t);
    const adapter = adapterWithToken("U21", 5_000, "token-1");
    (adapter as unknown as { outboundMediaMessages: (files: unknown[]) => Promise<unknown> }).outboundMediaMessages =
      async (files) =>
        files.length > 0 ? [{ type: "image", originalContentUrl: "https://x/map.png", previewImageUrl: "https://x/map.png" }] : [];
    adapter.holdReplies("line:U21", "hold-m21a");
    await adapter.postMessage("line:U21", "営業時間は10時からです。");
    await adapter.postMessage("line:U21", { markdown: "地図です。", files: [{}] } as never);

    // The customer writes again; the message joins the running turn (line-steer.ts).
    giveToken(adapter, "U21", 0, "token-2");
    adapter.holdReplies("line:U21", "hold-m21b");
    assert.equal(adapter.dropHeldText("line:U21"), 2, "both posts' words go, the picture stays");
    await adapter.postMessage("line:U21", "営業時間は10時から、駐車場は2台分あります。");

    channelTurnEnded("hold", "line", "hold-m21a", true);
    t.mock.timers.tick(1_500);
    await settled();
    assert.equal(sent.length, 1);
    assert.equal(sent[0]!.body.replyToken, "token-2");
    assert.deepEqual(
      sent[0]!.body.messages.map((m) => m.type),
      ["image", "text"],
    );
    assert.deepEqual(texts(sent[0])?.slice(1), ["営業時間は10時から、駐車場は2台分あります。"]);
  });

  it("sends the dropped words after all when the turn writes nothing new", async (t) => {
    const sent = setup(t);
    const adapter = adapterWithToken("U22");
    adapter.holdReplies("line:U22", "hold-m22");
    await adapter.postMessage("line:U22", "営業時間は10時からです。");
    assert.equal(adapter.dropHeldText("line:U22"), 1);
    assert.equal(adapter.dropHeldText("line:U22"), 0, "nothing left to drop");
    channelTurnEnded("hold", "line", "hold-m22", true);
    t.mock.timers.tick(1_500);
    await settled();
    assert.equal(sent.length, 1);
    assert.deepEqual(texts(sent[0]), ["営業時間は10時からです。"]);
  });

  it("sends nothing of a failed turn, words dropped earlier included", async (t) => {
    const sent = setup(t);
    const adapter = adapterWithToken("U23");
    adapter.holdReplies("line:U23", "hold-m23");
    await adapter.postMessage("line:U23", "営業時間は");
    adapter.dropHeldText("line:U23");
    adapter.dropHeld("line:U23");
    channelTurnEnded("hold", "line", "hold-m23", false);
    t.mock.timers.tick(1_500);
    await settled();
    assert.equal(sent.length, 0);
  });

  it("lets a step wait for a picture still uploading before it drops words", async (t) => {
    setup(t);
    const adapter = adapterWithToken("U24");
    let finishUpload: (messages: Array<Record<string, unknown>>) => void = () => {};
    (adapter as unknown as { outboundMediaMessages: () => Promise<unknown> }).outboundMediaMessages = () =>
      new Promise((resolve) => {
        finishUpload = resolve;
      });
    adapter.holdReplies("line:U24", "hold-m24");
    const posting = adapter.postMessage("line:U24", { markdown: "地図です。", files: [{}] } as never);
    let ready = false;
    void adapter.settleHeld("line:U24").then(() => {
      ready = true;
    });
    for (let i = 0; i < 8; i++) {
      t.mock.timers.tick(25);
      await settled();
    }
    assert.equal(ready, false, "still uploading");
    finishUpload([{ type: "image", originalContentUrl: "https://x/a.png", previewImageUrl: "https://x/a.png" }]);
    await posting;
    for (let i = 0; i < 4; i++) {
      t.mock.timers.tick(25);
      await settled();
    }
    assert.equal(ready, true);
    assert.equal(adapter.dropHeldText("line:U24"), 1, "the post's words are in the hold by then");
  });

  it("knows when it last sent to a chat", async (t) => {
    setup(t);
    const adapter = adapterWithToken("U25");
    assert.equal(adapter.lastSentTime("line:U25"), null);
    await adapter.postMessage("line:U25", "こんにちは");
    assert.equal(typeof adapter.lastSentTime("line:U25"), "number");
  });

  it("takes in a post that arrives just after the turn ended", async (t) => {
    const sent = setup(t);
    const adapter = adapterWithToken("U2");
    adapter.holdReplies("line:U2", "hold-m2");
    await adapter.postMessage("line:U2", "Checking…");
    channelTurnEnded("hold", "line", "hold-m2", true);
    t.mock.timers.tick(1_000);
    await adapter.postMessage("line:U2", "Done.");
    t.mock.timers.tick(1_000);
    await settled();
    assert.equal(sent.length, 0, "a late post restarts the quiet spell");
    t.mock.timers.tick(500);
    await settled();
    assert.deepEqual(texts(sent[0]), ["Checking…", "Done."]);
    assert.equal(sent.length, 1);
  });

  it("waits for a picture still uploading when the turn ends", async (t) => {
    const sent = setup(t);
    const adapter = adapterWithToken("U8");
    let finishUpload: (messages: Array<Record<string, unknown>>) => void = () => {};
    (adapter as unknown as { outboundMediaMessages: () => Promise<unknown> }).outboundMediaMessages = () =>
      new Promise((resolve) => {
        finishUpload = resolve;
      });
    adapter.holdReplies("line:U8", "hold-m8");
    const posting = adapter.postMessage("line:U8", { markdown: " ", files: [] } as never);
    channelTurnEnded("hold", "line", "hold-m8", true);
    t.mock.timers.tick(5_000);
    await settled();
    assert.equal(sent.length, 0, "the upload is part of this reply");
    finishUpload([{ type: "image", originalContentUrl: "https://x/a.png", previewImageUrl: "https://x/a.png" }]);
    await posting;
    t.mock.timers.tick(1_500);
    await settled();
    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0]!.body.messages.map((m) => m.type), ["image"]);
  });

  it("replies with what it has just before the window closes, then pushes the rest", async (t) => {
    const sent = setup(t);
    const adapter = adapterWithToken("U3", 40_000);
    adapter.holdReplies("line:U3", "hold-m3");
    await adapter.postMessage("line:U3", "Still working on it.");
    t.mock.timers.tick(9_000); // 49 s after the message: the reply goes
    await settled();
    assert.equal(sent.length, 1);
    assert.equal(sent[0]!.url, "https://api.line.me/v2/bot/message/reply");
    assert.deepEqual(texts(sent[0]), ["Still working on it."]);

    await adapter.postMessage("line:U3", "Here it is.");
    assert.equal(sent.length, 2);
    assert.equal(sent[1]!.url, "https://api.line.me/v2/bot/message/push");
  });

  it("puts buttons queued mid-turn on the last message of the reply", async (t) => {
    const { queueReplyExtras } = await import("./line-reply-extras.js");
    const sent = setup(t);
    const adapter = adapterWithToken("U4");
    adapter.holdReplies("line:U4", "hold-m4");
    await adapter.postMessage("line:U4", "Let me look at the plans.");
    queueReplyExtras("hold", "line:U4", { messages: [], buttons: [{ label: "Basic" }, { label: "Pro" }] });
    await adapter.postMessage("line:U4", "Which plan would you like?");
    channelTurnEnded("hold", "line", "hold-m4", true);
    t.mock.timers.tick(1_500);
    await settled();
    const messages = sent[0]!.body.messages;
    assert.equal("quickReply" in messages[0]!, false);
    assert.equal((messages[1]!.quickReply as { items: unknown[] }).items.length, 2);
  });

  it("answers a message sent mid-turn in the same reply, with the newer token", async (t) => {
    const sent = setup(t);
    const adapter = adapterWithToken("U5", 5_000, "token-1");
    adapter.holdReplies("line:U5", "hold-m5a");
    await adapter.postMessage("line:U5", "Looking now.");
    giveToken(adapter, "U5", 0, "token-2");
    adapter.holdReplies("line:U5", "hold-m5b"); // joins the running turn
    await adapter.postMessage("line:U5", "Both are free on Friday.");
    channelTurnEnded("hold", "line", "hold-m5a", true);
    t.mock.timers.tick(1_500);
    await settled();
    assert.equal(sent.length, 1);
    assert.equal(sent[0]!.body.replyToken, "token-2");
    assert.deepEqual(texts(sent[0]), ["Looking now.", "Both are free on Friday."]);
  });

  it("holds nothing once the token is used, and sends nothing for a silent turn", async (t) => {
    const sent = setup(t);
    const adapter = adapterWithToken("U6");
    adapter.holdReplies("line:U6", "hold-m6");
    channelTurnEnded("hold", "line", "hold-m6", true);
    t.mock.timers.tick(1_500);
    await settled();
    assert.equal(sent.length, 0);

    await adapter.postMessage("line:U6", "Later note.");
    assert.equal(sent.length, 1, "with no hold, a post goes straight out");
    adapter.holdReplies("line:U6", "hold-m6b"); // token now used: no hold
    await adapter.postMessage("line:U6", "Another.");
    assert.equal(sent.length, 2);
    assert.equal(sent[1]!.url, "https://api.line.me/v2/bot/message/push");
  });

  it("holds for each message that reaches the agent, and lets go if its turn never starts", async () => {
    const calls: string[] = [];
    const adapter = {
      holdReplies: (threadId: string, messageId: string) => void calls.push(`hold ${threadId} ${messageId}`),
      releaseHold: (threadId: string, messageId: string) => void calls.push(`release ${threadId} ${messageId}`),
    };
    const handlers = holdLineRepliesPerTurn(
      {
        onDirectMessage: async () => {
          calls.push("agent");
        },
        onMention: async () => {
          throw new Error("dispatch failed");
        },
        onSubscribedMessage: false,
      },
      adapter,
    );
    const thread = { id: "line:U7" } as never;
    const message = { id: "m7" } as never;
    const noDefault = async () => {};
    const onDirectMessage = handlers.onDirectMessage as Exclude<typeof handlers.onDirectMessage, false | undefined>;
    await onDirectMessage(thread, message, noDefault, {} as never);
    const onMention = handlers.onMention as Exclude<typeof handlers.onMention, false | undefined>;
    await assert.rejects(onMention(thread, message, noDefault, {} as never), /dispatch failed/);
    assert.equal(handlers.onSubscribedMessage, false);
    assert.deepEqual(calls, ["hold line:U7 m7", "agent", "hold line:U7 m7", "release line:U7 m7"]);
  });
});

describe("packLineMessages", () => {
  const text = (value: string) => ({ type: "text", text: value });

  it("leaves five or fewer messages as they are", () => {
    const messages = [text("a"), text("b"), text("c")];
    assert.equal(packLineMessages(messages), messages);
  });

  it("joins neighbouring texts past five, around a picture", () => {
    const image = { type: "image", originalContentUrl: "https://x/a.png", previewImageUrl: "https://x/a.png" };
    const packed = packLineMessages([text("a"), text("b"), image, text("c"), text("d"), text("e")]);
    assert.deepEqual(packed, [text("a\n\nb"), image, text("c\n\nd\n\ne")]);
  });

  it("never joins past LINE's text limit", () => {
    const long = "x".repeat(3_000);
    const packed = packLineMessages([text(long), text(long), text(long), text("a"), text("b"), text("c")]);
    assert.equal(packed.length, 3);
    assert.ok(packed.every((m) => String(m.text).length <= 5_000));
  });
});

describe("groups", () => {
  const SECRET = "group-channel-secret";
  const GROUP = `C${"a".repeat(32)}`;
  const ROOM = `R${"b".repeat(32)}`;
  const selfMention = (text: string, at = 0, length = 4) => ({
    type: "text",
    text,
    mention: { mentionees: [{ index: at, length, type: "user", isSelf: true }] },
  });

  async function setup(t: TestContext, options: { groups: boolean }) {
    const root = join(tmpdir(), `line-groups-${process.pid}-${Math.random().toString(36).slice(2)}`);
    process.env.LINE_CHANNEL_SECRET__GROUPS = SECRET;
    process.env.LINE_CHANNEL_ACCESS_TOKEN__GROUPS = "groups-token";
    const requested: string[] = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: Request | URL | string) => {
      const url = String(input);
      requested.push(url);
      if (url.includes("/message/reply") || url.includes("/message/push")) {
        return new Response(JSON.stringify({ sentMessages: [{ id: "s1" }] }), { status: 200 });
      }
      return new Response(JSON.stringify({ displayName: url.includes("/member/U2") ? "Ren" : "Aoi" }), { status: 200 });
    }) as typeof fetch;
    t.after(() => {
      globalThis.fetch = originalFetch;
      delete process.env.LINE_CHANNEL_SECRET__GROUPS;
      delete process.env.LINE_CHANNEL_ACCESS_TOKEN__GROUPS;
      rmSync(root, { recursive: true, force: true });
    });
    const groupLog = createFileLineGroupLog({ rootDir: root, agentSlug: "groups", now: () => 2_000 });
    const forgotten: Array<{ chatId: string; messageId: string }> = [];
    const adapter = createLineAdapter({
      agentSlug: "groups",
      envKeys: { channelSecret: "LINE_CHANNEL_SECRET__GROUPS", accessToken: "LINE_CHANNEL_ACCESS_TOKEN__GROUPS" },
      userName: "Lin",
      groups: options.groups,
      groupLog,
      forgetUnsent: async ({ chatId, messageId }) => void forgotten.push({ chatId, messageId }),
    });
    const handled: Array<{ threadId: string; text: string; isMention: unknown; author: string; name: string }> = [];
    await adapter.initialize({
      processMessage: async (
        _adapter: unknown,
        threadId: string,
        factory: () => Promise<{ text: string; isMention?: boolean; author: { userId: string; fullName: string } }>,
      ) => {
        const message = await factory();
        handled.push({
          threadId,
          text: message.text,
          isMention: message.isMention,
          author: message.author.userId,
          name: message.author.fullName,
        });
      },
    } as never);
    const deliver = async (events: unknown[]) => {
      const body = JSON.stringify({ events });
      const signature = createHmac("sha256", SECRET).update(body, "utf8").digest("base64");
      const pending: Promise<unknown>[] = [];
      const response = await adapter.handleWebhook(
        new Request("https://runtime.test/webhook", { method: "POST", headers: { "x-line-signature": signature }, body }),
        { waitUntil: (task) => void pending.push(task) },
      );
      assert.equal(response.status, 200);
      await Promise.all(pending);
    };
    const logged = () => groupLog.since(GROUP, null, Number.MAX_SAFE_INTEGER, "");
    return { adapter, deliver, handled, logged, requested, forgotten, root };
  }

  const groupMessage = (id: string, message: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
    type: "message",
    webhookEventId: `ev-${id}`,
    timestamp: 1_000,
    replyToken: `rt-${id}`,
    source: { type: "group", groupId: GROUP, userId: "U1" },
    message: { ...message, id },
    ...extra,
  });

  it("tells a group or room id from a person's", () => {
    assert.equal(isLineGroupChatId(GROUP), true);
    assert.equal(isLineGroupChatId(ROOM), true);
    assert.equal(isLineGroupChatId(`U${"c".repeat(32)}`), false);
  });

  it("with group replies off, keeps nothing and answers nothing", async (t) => {
    const { deliver, handled, logged } = await setup(t, { groups: false });
    await deliver([groupMessage("m1", selfMention("@Lin hello"))]);
    assert.deepEqual(handled, []);
    assert.deepEqual(await logged(), []);
  });

  it("logs every group message and hands the agent only a mention of itself", async (t) => {
    const { adapter, deliver, handled, logged } = await setup(t, { groups: true });
    await deliver([
      groupMessage("m1", { type: "text", text: "lunch at noon?" }),
      groupMessage("m2", { type: "image" }),
      groupMessage("m3", {
        type: "text",
        text: "@All meeting moved",
        mention: { mentionees: [{ index: 0, length: 4, type: "all" }] },
      }),
      groupMessage("m4", selfMention("@Lin what time is lunch?"), {
        source: { type: "group", groupId: GROUP, userId: "U2" },
      }),
    ]);
    assert.deepEqual(handled, [
      { threadId: `line:${GROUP}`, text: "what time is lunch?", isMention: true, author: "U2", name: "Ren" },
    ]);
    assert.deepEqual(
      (await logged()).map((entry) => [entry.id, entry.senderId, entry.text]),
      [
        ["m1", "U1", "lunch at noon?"],
        ["m2", "U1", "[photo]"],
        ["m3", "U1", "@All meeting moved"],
        ["m4", "U2", "@Lin what time is lunch?"],
      ],
    );
    assert.equal(adapter.isDM(`line:${GROUP}`), false);
    assert.equal(adapter.isDM("line:U1"), true);
  });

  it("names a group member from the group's member list, not the friends-only profile", async (t) => {
    const { deliver, requested } = await setup(t, { groups: true });
    await deliver([groupMessage("m1", selfMention("@Lin hi"))]);
    assert.ok(requested.some((url) => url.endsWith(`/v2/bot/group/${GROUP}/member/U1`)), requested.join("\n"));
    assert.ok(!requested.some((url) => url.includes("/v2/bot/profile/")));
  });

  it("answers a mention from someone LINE didn't name, as an unnamed sender", async (t) => {
    const { deliver, handled } = await setup(t, { groups: true });
    await deliver([groupMessage("m1", selfMention("@Lin hi"), { source: { type: "group", groupId: GROUP } })]);
    assert.deepEqual(handled.map((h) => [h.author, h.text]), [["", "hi"]]);
  });

  it("answers a room the same way, under the room's id", async (t) => {
    const { deliver, handled, requested } = await setup(t, { groups: true });
    await deliver([
      groupMessage("m1", selfMention("@Lin hi"), { source: { type: "room", roomId: ROOM, userId: "U1" } }),
    ]);
    assert.deepEqual(handled.map((h) => h.threadId), [`line:${ROOM}`]);
    assert.ok(requested.some((url) => url.endsWith(`/v2/bot/room/${ROOM}/member/U1`)));
  });

  it("answers in the group with the mention's free reply token", async (t) => {
    const { adapter, deliver, requested } = await setup(t, { groups: true });
    await deliver([groupMessage("m1", selfMention("@Lin hi"))]);
    requested.length = 0;
    await adapter.postMessage(`line:${GROUP}`, "hello everyone");
    assert.deepEqual(requested, ["https://api.line.me/v2/bot/message/reply"]);
  });

  it("shows no typing dots in a group: LINE has none there", async (t) => {
    const { adapter, requested } = await setup(t, { groups: true });
    await adapter.startTyping(`line:${GROUP}`);
    assert.deepEqual(requested, []);
  });

  it("an unsent group message leaves the log and is forgotten", async (t) => {
    const { deliver, logged, forgotten } = await setup(t, { groups: true });
    await deliver([groupMessage("m1", { type: "text", text: "oops" })]);
    await deliver([
      {
        type: "unsend",
        webhookEventId: "ev-unsend",
        timestamp: 1_500,
        source: { type: "group", groupId: GROUP, userId: "U1" },
        unsend: { messageId: "m1" },
      },
    ]);
    assert.deepEqual(await logged(), []);
    assert.deepEqual(forgotten, [{ chatId: GROUP, messageId: "m1" }]);
  });

  it("leaving a group deletes its log", async (t) => {
    const { deliver, root } = await setup(t, { groups: true });
    await deliver([groupMessage("m1", { type: "text", text: "hi all" })]);
    const file = lineGroupLogFile(root, "groups", GROUP)!;
    assert.ok(readFileSync(file, "utf8").includes("hi all"));
    await deliver([{ type: "leave", webhookEventId: "ev-leave", timestamp: 1_600, source: { type: "group", groupId: GROUP } }]);
    assert.throws(() => readFileSync(file, "utf8"));
  });
});

describe("group mention text", () => {
  const mention = (index: number, length: number, isSelf = true) => ({
    mention: { mentionees: [{ index, length, type: "user", isSelf }] },
  });

  it("knows a mention of itself from @All and from someone else", () => {
    assert.equal(mentionsSelf(mention(0, 4)), true);
    assert.equal(mentionsSelf(mention(0, 4, false)), false);
    assert.equal(mentionsSelf({ mention: { mentionees: [{ index: 0, length: 4, type: "all" }] } }), false);
    assert.equal(mentionsSelf({}), false);
  });

  it("takes its own @-name out of the text, wherever it is", () => {
    assert.equal(withoutSelfMention("@Lin what's for lunch", mention(0, 4)), "what's for lunch");
    assert.equal(withoutSelfMention("hey @Lin can you check", mention(4, 4)), "hey can you check");
  });

  it("leaves the text alone when the span isn't an @-name", () => {
    assert.equal(withoutSelfMention("hello there", mention(2, 4)), "hello there");
    assert.equal(withoutSelfMention("@Lin", mention(0, 4)), "@Lin");
  });

  it("notes what a non-text message was", () => {
    assert.equal(groupLogText({ type: "image" }), "[photo]");
    assert.equal(groupLogText({ type: "sticker" }), "[sticker]");
    assert.equal(groupLogText({ type: "file", fileName: "menu.pdf" }), "[file: menu.pdf]");
    assert.equal(groupLogText({ type: "text", text: "hi" }), "hi");
  });
});

describe("a chat with staff", () => {
  // A customer handed to staff (line-pause.ts): the agent still reads them,
  // and a turn that STARTED with staff sends nothing unless the agent takes
  // the chat back during it.
  type Call = { url: string };

  function setup(t: TestContext): Call[] {
    process.env.LINE_CHANNEL_ACCESS_TOKEN__STAFF = "token";
    const calls: Call[] = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: Request | URL | string) => {
      calls.push({ url: input instanceof Request ? input.url : String(input) });
      return new Response(JSON.stringify({ sentMessages: [{ id: "sent-1" }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;
    t.after(() => {
      globalThis.fetch = originalFetch;
      delete process.env.LINE_CHANNEL_ACCESS_TOKEN__STAFF;
    });
    return calls;
  }

  function staffAdapter(withStaff: Set<string>) {
    const unsent: string[] = [];
    const adapter = createLineAdapter({
      agentSlug: "staff",
      envKeys: { channelSecret: "LINE_CHANNEL_SECRET__STAFF", accessToken: "LINE_CHANNEL_ACCESS_TOKEN__STAFF" },
      userName: "Staff",
      handedToStaff: (lineUserId) => withStaff.has(lineUserId),
      onUnsent: ({ lineUserId }) => unsent.push(lineUserId),
    });
    return { adapter, unsent };
  }

  // Only real sends: a push is followed by LINE's usage check (line-quota.ts).
  const sends = (calls: Call[]) =>
    calls.filter((c) => /\/v2\/bot\/message\/(reply|push)$/.test(c.url));
  const typing = (calls: Call[]) => calls.filter((c) => c.url.includes("/chat/loading/start"));

  it("sends nothing and shows no typing for a turn that started with staff", async (t) => {
    const calls = setup(t);
    const { adapter, unsent } = staffAdapter(new Set(["U1"]));
    adapter.beginTurn("line:U1", true);
    await adapter.startTyping("line:U1");
    await adapter.postMessage("line:U1", "I'll leave this to the staff.");
    assert.equal(sends(calls).length, 0);
    assert.equal(typing(calls).length, 0);
    assert.deepEqual(unsent, ["U1"]);
  });

  it("sends once the agent takes the chat back during the turn", async (t) => {
    const calls = setup(t);
    const withStaff = new Set(["U1"]);
    const { adapter, unsent } = staffAdapter(withStaff);
    adapter.beginTurn("line:U1", true);
    withStaff.delete("U1"); // line_pause resume
    await adapter.postMessage("line:U1", "Happy to help again.");
    assert.equal(sends(calls).length, 1);
    assert.deepEqual(unsent, []);
  });

  it("still sends the hand-over turn's own reply", async (t) => {
    const calls = setup(t);
    const withStaff = new Set<string>();
    const { adapter } = staffAdapter(withStaff);
    adapter.beginTurn("line:U1", false);
    withStaff.add("U1"); // line_pause pause, mid-turn
    await adapter.postMessage("line:U1", "Staff will answer you here.");
    assert.equal(sends(calls).length, 1);
  });

  it("keeps a running turn's choice when the customer writes again during it", async (t) => {
    const calls = setup(t);
    const withStaff = new Set<string>();
    const { adapter } = staffAdapter(withStaff);
    (adapter as unknown as { replyTokens: Map<string, unknown> }).replyTokens.set("U1", {
      token: "reply-token",
      receivedAt: Date.now(),
      used: false,
    });
    adapter.beginTurn("line:U1", false);
    adapter.holdReplies("line:U1", "staff-m1");
    withStaff.add("U1"); // handed over during the turn
    adapter.beginTurn("line:U1", true); // "ok, thanks" arrives while it runs
    await adapter.postMessage("line:U1", "Staff will answer you here.");
    channelTurnEnded("staff", "line", "staff-m1", true);
    await new Promise((resolve) => setTimeout(resolve, 1_700));
    assert.equal(sends(calls).length, 1, "the hand-over reply still goes out");
  });

  it("answers another customer as usual", async (t) => {
    const calls = setup(t);
    const { adapter } = staffAdapter(new Set(["U1"]));
    adapter.beginTurn("line:U1", true);
    adapter.beginTurn("line:U2", false);
    await adapter.postMessage("line:U2", "Hello!");
    assert.equal(sends(calls).length, 1);
  });

  it("answers as usual once the hand-over has ended", async (t) => {
    const calls = setup(t);
    const withStaff = new Set(["U1"]);
    const { adapter } = staffAdapter(withStaff);
    adapter.beginTurn("line:U1", true);
    withStaff.delete("U1"); // 3 hours passed
    adapter.beginTurn("line:U1", false);
    await adapter.postMessage("line:U1", "Hello again!");
    assert.equal(sends(calls).length, 1);
  });
});
