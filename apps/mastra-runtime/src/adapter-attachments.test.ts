import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, type TestContext } from "node:test";

import { createAdapterAttachmentHydrator } from "./adapter-attachments.js";
import type { HydratableMessage } from "./lark-attachments.js";

type TestAttachment = HydratableMessage["attachments"][number];

/**
 * A workspace root of its own per test, plus the control plane pinned OFF so
 * `uploadChannelMedia` short-circuits instead of reaching for a durable copy.
 */
async function workspace(t: TestContext): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "adapter-hydrate-"));
  const priorRoot = process.env.MASTRA_ROOT;
  const priorApp = process.env.APP_URL;
  const priorAudit = process.env.FUNFO_AUDIT_INGEST_URL;
  process.env.MASTRA_ROOT = root;
  // saveInboundFile → loadEnv() validates these even though the hydrator
  // only consumes `root`.
  process.env.TENANT_ID ??= "test-tenant";
  process.env.FUNFO_GATEWAY_SECRET ??= "test-secret";
  delete process.env.APP_URL;
  delete process.env.FUNFO_AUDIT_INGEST_URL;
  t.after(() => {
    rmSync(root, { recursive: true, force: true });
    if (priorRoot === undefined) delete process.env.MASTRA_ROOT;
    else process.env.MASTRA_ROOT = priorRoot;
    if (priorApp !== undefined) process.env.APP_URL = priorApp;
    if (priorAudit !== undefined) process.env.FUNFO_AUDIT_INGEST_URL = priorAudit;
  });
  return root;
}

function message(attachments: TestAttachment[], id = "m1"): HydratableMessage {
  return { id, text: "look at this", attachments };
}

/**
 * A fake control plane at cp.test for the Drive lane: mint, R2 PUT, finalize.
 * `withControlPlane` must run AFTER `workspace`, which pins the app URL off.
 */
function withControlPlane(
  t: TestContext,
  mint: { objectId: string; modelUrl: string | null },
): void {
  process.env.APP_URL = "https://cp.test";
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: Request | URL | string) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url === "https://cp.test/api/runtime/channel-media") {
      return Response.json({
        uploadUrl: "https://bucket.test/put",
        mediaPath: `/api/drive/objects/${mint.objectId}/preview`,
        publicPath: null,
        objectId: mint.objectId,
        modelUrl: mint.modelUrl,
      });
    }
    if (url === "https://bucket.test/put") return new Response(null, { status: 200 });
    if (url === "https://cp.test/api/runtime/drive/finalize") return Response.json({ object: {} });
    return new Response("unexpected", { status: 500 });
  }) as typeof fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
    delete process.env.APP_URL;
  });
}

function image(name: string, bytes: Buffer, mimeType = "image/png"): TestAttachment {
  return { type: "image", mimeType, name, fetchData: () => Promise.resolve(bytes) };
}

describe("createAdapterAttachmentHydrator", () => {
  it("saves the original and keeps an in-budget picture exactly as it was", async (t) => {
    const root = await workspace(t);
    const bytes = Buffer.from("png-bytes");
    const msg = message([image("photo.png", bytes)], "1756180000.123456");

    await createAdapterAttachmentHydrator({ agentSlug: "test", platform: "slack" })(msg);

    const att = msg.attachments[0]!;
    assert.equal(msg.attachments.length, 1, "an inlinable picture stays in the list");
    assert.deepEqual(await att.fetchData!(), bytes);
    const saved = join(root, "agents", "test", "slack-inbound", "1756180000.123456", "photo.png");
    assert.deepEqual(readFileSync(saved), bytes, "the ORIGINAL bytes land in the workspace");
    assert.match(
      msg.text,
      /original file saved to workspace path: slack-inbound\/1756180000\.123456\/photo\.png/,
    );
    assert.doesNotMatch(msg.text, /reduced resolution/, "nothing was re-encoded");
  });

  it("keeps no Drive copy of a file from another app's conversation", async (t) => {
    // The other app keeps its users' files. Ours is the working copy in the
    // agent's folder, and the picture is shown to the model from the message.
    const root = await workspace(t);
    process.env.APP_URL = "https://cp.test";
    const originalFetch = globalThis.fetch;
    const asked: string[] = [];
    globalThis.fetch = (async (input: Request | URL | string) => {
      asked.push(input instanceof Request ? input.url : String(input));
      return new Response("unexpected", { status: 500 });
    }) as typeof fetch;
    t.after(() => {
      globalThis.fetch = originalFetch;
      delete process.env.APP_URL;
    });
    const bytes = Buffer.from("png-bytes");
    const msg = message([image("receipt.png", bytes)], "9d0c1d3e-0000-4000-8000-000000000001");

    await createAdapterAttachmentHydrator({ agentSlug: "test", platform: "agentos", durableCopy: false })(msg);

    assert.deepEqual(asked, [], "the control plane is not asked for a Drive copy");
    assert.equal(msg.attachments.length, 1, "the picture stays for the model to see");
    assert.deepEqual(await msg.attachments[0]!.fetchData!(), bytes);
    const saved = join(root, "agents", "test", "agentos-inbound", "9d0c1d3e-0000-4000-8000-000000000001", "receipt.png");
    assert.deepEqual(readFileSync(saved), bytes, "the original lands in the agent's folder");
    assert.match(msg.text, /original file saved to workspace path: agentos-inbound\/9d0c1d3e-0000-4000-8000-000000000001\/receipt\.png/);
    assert.doesNotMatch(msg.text, /saved to Drive/);
  });

  it("drops what it cannot cap, so the message itself still persists", async (t) => {
    // A PDF is not something ffmpeg can shrink. Before the cap existed this
    // is precisely the payload that took the whole inbound message down.
    const root = await workspace(t);
    const bytes = Buffer.alloc(500 * 1024, 3);
    const msg = message([
      { type: "file", mimeType: "application/pdf", name: "deck.pdf", fetchData: () => Promise.resolve(bytes) },
    ]);

    await createAdapterAttachmentHydrator({ agentSlug: "test", platform: "slack" })(msg);

    assert.equal(msg.attachments.length, 0, "core inlines anything left carrying fetchData");
    assert.match(msg.text, /too large to show you directly/);
    assert.match(msg.text, /slack-inbound\/m1\/deck\.pdf/);
    const saved = join(root, "agents", "test", "slack-inbound", "m1", "deck.pdf");
    assert.equal(readFileSync(saved).byteLength, bytes.byteLength, "the original is untouched");
  });

  it("hands the model the Drive copy by URL when the control plane signs one", async (t) => {
    // Well past the inline budget, and on Slack with a `url_private` the
    // model could never fetch. Neither matters once the Drive copy has a
    // signed URL: no re-encode, no base64, and the platform URL is replaced.
    const root = await workspace(t);
    const modelUrl = "https://cp.test/api/attachments/obj-1?exp=1&u=owner&t=tenant&sig=s";
    withControlPlane(t, { objectId: "obj-1", modelUrl });
    const bytes = Buffer.alloc(900 * 1024, 5);
    const msg = message([
      {
        type: "image",
        mimeType: "image/jpeg",
        name: "receipt.jpg",
        url: "https://files.slack.com/files-pri/T1-F1/receipt.jpg",
        fetchData: () => Promise.resolve(bytes),
      },
    ]);

    await createAdapterAttachmentHydrator({ agentSlug: "test", platform: "slack" })(msg);

    assert.equal(msg.attachments.length, 1);
    const att = msg.attachments[0]!;
    assert.equal(att.url, modelUrl);
    assert.equal(att.fetchData, undefined, "core would base64 fetchData in preference to url");
    assert.equal(att.mimeType, "image/jpeg");
    assert.match(msg.text, /attached: receipt\.jpg — original file saved to workspace path: slack-inbound\/m1\/receipt\.jpg/);
    assert.match(msg.text, /saved to Drive \(agent computer sign-in required\): https:\/\/cp\.test\/api\/drive\/objects\/obj-1\/preview\]/);
    assert.doesNotMatch(msg.text, /reduced resolution|too large to show/);
    const saved = join(root, "agents", "test", "slack-inbound", "m1", "receipt.jpg");
    assert.deepEqual(readFileSync(saved), bytes, "the ORIGINAL bytes land in the workspace");
  });

  it("shares one budget across a message and drops the tail once it is spent", async (t) => {
    // Every attachment of one message lands in ONE stored row, so eight
    // individually-fine pictures are not eight separate decisions.
    await workspace(t);
    const attachments = Array.from({ length: 8 }, (_, i) =>
      image(`shot-${i}.png`, Buffer.alloc(60 * 1024, i + 1)),
    );
    const msg = message(attachments);

    await createAdapterAttachmentHydrator({ agentSlug: "test", platform: "slack" })(msg);

    assert.equal(msg.attachments.length, 6, "the budget stops paying out before the row is too big");
    const inlined = await Promise.all(msg.attachments.map((att) => att.fetchData!()));
    const total = inlined.reduce((sum, buf) => sum + buf.byteLength, 0);
    assert.ok(total <= 400 * 1024, `inlined ${total} bytes across the message`);
    assert.match(msg.text, /this message carries several files/);
    // Dropped from the prompt, never from the workspace.
    for (let i = 0; i < 8; i += 1) {
      assert.match(msg.text, new RegExp(`slack-inbound/m1/shot-${i}\\.png`));
    }
  });

  it("refuses an oversized file on its declared size, without downloading it", async (t) => {
    await workspace(t);
    let fetched = false;
    const msg = message([
      {
        type: "image",
        mimeType: "image/jpeg",
        name: "raw.jpg",
        size: 25 * 1024 * 1024,
        fetchData: () => {
          fetched = true;
          return Promise.resolve(Buffer.alloc(1));
        },
      },
    ]);

    await createAdapterAttachmentHydrator({ agentSlug: "test", platform: "slack" })(msg);

    assert.equal(fetched, false, "Slack declares the size, so nothing is pulled through memory");
    assert.equal(msg.attachments.length, 0, "its fetchData is still the adapter's uncapped one");
    assert.match(msg.text, /25\.0MB, too large/);
  });

  it("names a too-large file the model can't read, and leaves core nothing to download", async (t) => {
    await workspace(t);
    let fetches = 0;
    const msg = message([
      {
        // Teams shape: no declared size, so it is fetched once to find out.
        type: "file",
        mimeType: "text/csv",
        name: "export.csv",
        fetchData: () => {
          fetches += 1;
          return Promise.resolve(Buffer.alloc(21 * 1024 * 1024));
        },
      },
    ]);

    await createAdapterAttachmentHydrator({ agentSlug: "test", platform: "teams" })(msg);

    assert.equal(fetches, 1);
    assert.equal(msg.attachments.length, 1, "still named in the list");
    assert.equal(msg.attachments[0]!.fetchData, undefined, "core would fetch it again and paste the text in");
    assert.match(msg.text, /21\.0MB, too large/);
  });

  it("lands a file the model can't read on disk and says where", async (t) => {
    const root = await workspace(t);
    const bytes = Buffer.from("xlsx-bytes");
    const msg = message([
      {
        type: "file",
        mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        name: "books.xlsx",
        fetchData: () => Promise.resolve(bytes),
      },
    ]);

    await createAdapterAttachmentHydrator({ agentSlug: "test", platform: "teams" })(msg);

    // Kept in the list: core doesn't inline this mime type, it just names it.
    assert.equal(msg.attachments.length, 1);
    // Without `fetchData`: core 1.81+ would otherwise download it again and
    // keep a second copy outside the person's folder (or paste a text file
    // into the prompt).
    assert.equal(msg.attachments[0]!.fetchData, undefined);
    assert.match(msg.text, /file received and saved to workspace path: teams-inbound\/m1\/books\.xlsx/);
    assert.deepEqual(
      readFileSync(join(root, "agents", "test", "teams-inbound", "m1", "books.xlsx")),
      bytes,
    );
  });

  it("says so when a file from another app could not be taken, shown to the model or not", async (t) => {
    await workspace(t);
    const failing = () => Promise.reject(new Error("the file could not be downloaded (HTTP 403)"));
    const msg = message([
      { type: "file", mimeType: "application/vnd.ms-excel", name: "sales.xls", fetchData: failing },
      { type: "image", mimeType: "image/png", name: "chart.png", fetchData: failing },
      image("ok.png", Buffer.from("png-bytes")),
    ]);

    await createAdapterAttachmentHydrator({ agentSlug: "test", platform: "agentos", durableCopy: false })(msg);

    // Asking its address again fails the same way, so the two leave the list, and each is named once.
    assert.deepEqual(msg.attachments.map((file) => file.name), ["ok.png"]);
    assert.match(msg.text, /\[attached: sales\.xls — it could not be taken from the other app/);
    assert.match(msg.text, /\[attached: chart\.png — it could not be taken from the other app/);
    assert.match(msg.text, /original file saved to workspace path: agentos-inbound\/m1\/ok\.png/);
  });

  it("keeps two same-named files in one message from overwriting each other", async (t) => {
    const root = await workspace(t);
    const first = Buffer.from("first");
    const second = Buffer.from("second");
    const msg = message([image("image.png", first), image("image.png", second)]);

    await createAdapterAttachmentHydrator({ agentSlug: "test", platform: "slack" })(msg);

    const dir = join(root, "agents", "test", "slack-inbound", "m1");
    assert.deepEqual(readFileSync(join(dir, "image.png")), first);
    assert.deepEqual(readFileSync(join(dir, "2-image.png")), second);
  });

  it("leaves a message alone when the download fails", async (t) => {
    // The adapter's own fetchData will fail core the same way, and core says
    // so in the prompt — better than silently dropping the attachment.
    const root = await workspace(t);
    const failing = () => Promise.reject(new Error("slack 403"));
    const msg = message([{ type: "image", mimeType: "image/png", name: "gone.png", fetchData: failing }]);

    await createAdapterAttachmentHydrator({ agentSlug: "test", platform: "slack" })(msg);

    assert.equal(msg.attachments.length, 1);
    assert.equal(msg.attachments[0]!.fetchData, failing, "untouched, so core reports the failure");
    assert.equal(msg.text, "look at this", "no note promises a file that isn't there");
    assert.equal(existsSync(join(root, "agents", "test", "slack-inbound")), false);
  });

  it("does nothing to a message with no attachments", async (t) => {
    await workspace(t);
    const msg = message([]);
    await createAdapterAttachmentHydrator({ agentSlug: "test", platform: "slack" })(msg);
    assert.equal(msg.text, "look at this");
  });
});
