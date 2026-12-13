import assert from "node:assert/strict";
import { readFileSync, rmSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, type TestContext } from "node:test";

import { normalize, type RawMessageEvent } from "@larksuite/channel";
import { parseMarkdown, stringifyMarkdown } from "chat";

import {
  MAX_ATTACHMENTS_PER_MESSAGE,
  createLarkAttachmentHydrator,
  type HydratableMessage,
} from "./lark-attachments.js";

const FEISHU = "https://open.feishu.cn";
const CP = "https://cp.test";

type FetchCall = { url: string; init?: RequestInit };

type Harness = {
  root: string;
  calls: FetchCall[];
};

/**
 * A workspace root of its own, the per-agent Lark creds, a fake Lark API
 * (tenant token + resource download) and a fake control plane at cp.test
 * (mint + R2 PUT + finalize). `mint` shapes what the control plane hands back
 * per resource — the `modelUrl` is what this whole module is about — and
 * `delayMs` lets a test make the FIRST resource the slowest one. Downloads are
 * JPEGs named `<key>.jpg` unless `contentType` / `filename` say otherwise.
 */
async function harness(
  t: TestContext,
  options: {
    bytes?: Buffer;
    mint?: (safeName: string) => { objectId: string; modelUrl: string | null };
    delayMs?: (key: string) => number;
    contentType?: string;
    filename?: (key: string) => string | null;
  } = {},
): Promise<Harness> {
  const root = await mkdtemp(join(tmpdir(), "lark-hydrate-"));
  const prior = {
    MASTRA_ROOT: process.env.MASTRA_ROOT,
    APP_URL: process.env.APP_URL,
    FUNFO_AUDIT_INGEST_URL: process.env.FUNFO_AUDIT_INGEST_URL,
  };
  process.env.MASTRA_ROOT = root;
  process.env.TENANT_ID ??= "test-tenant";
  process.env.FUNFO_GATEWAY_SECRET ??= "test-secret";
  process.env.APP_URL = CP;
  delete process.env.FUNFO_AUDIT_INGEST_URL;
  process.env.LARK_APP_ID__T = "app";
  process.env.LARK_APP_SECRET__T = "secret";

  const bytes = options.bytes ?? Buffer.from("jpeg-bytes");
  const mint =
    options.mint ??
    ((safeName: string) => ({
      objectId: `obj-${safeName}`,
      modelUrl: `${CP}/api/attachments/obj-${safeName}?exp=1&u=owner&t=tenant&sig=s`,
    }));
  const calls: FetchCall[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: Request | URL | string, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    calls.push({ url, init });
    if (url === `${FEISHU}/open-apis/auth/v3/tenant_access_token/internal`) {
      return Response.json({ code: 0, tenant_access_token: "tok", expire: 7200 });
    }
    const resource = url.match(/\/open-apis\/im\/v1\/messages\/[^/]+\/resources\/([^?]+)\?type=/);
    if (resource) {
      const key = decodeURIComponent(resource[1]!);
      const delay = options.delayMs?.(key) ?? 0;
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
      const filename = options.filename ? options.filename(key) : `${key}.jpg`;
      return new Response(bytes, {
        status: 200,
        headers: {
          "content-type": options.contentType ?? "image/jpeg",
          ...(filename ? { "content-disposition": `attachment; filename="${filename}"` } : {}),
        },
      });
    }
    if (url === `${CP}/api/runtime/channel-media`) {
      const body = JSON.parse(String(init?.body)) as { drive?: { filename?: string } };
      const minted = mint(body.drive?.filename ?? "file");
      return Response.json({
        uploadUrl: "https://bucket.test/put",
        mediaPath: `/api/drive/objects/${minted.objectId}/preview`,
        publicPath: null,
        objectId: minted.objectId,
        modelUrl: minted.modelUrl,
      });
    }
    if (url === "https://bucket.test/put") return new Response(null, { status: 200 });
    if (url === `${CP}/api/runtime/drive/finalize`) return Response.json({ object: {} });
    return new Response("unexpected", { status: 500 });
  }) as typeof fetch;

  t.after(() => {
    globalThis.fetch = originalFetch;
    rmSync(root, { recursive: true, force: true });
    for (const [name, value] of Object.entries(prior)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
  return { root, calls };
}

function hydrator() {
  return createLarkAttachmentHydrator({
    agentSlug: "test",
    envKeys: { appId: "LARK_APP_ID__T", appSecret: "LARK_APP_SECRET__T", domain: "LARK_DOMAIN__T" },
  });
}

function message(text: string, id = "om_1"): HydratableMessage {
  return { id, text, attachments: [] };
}

const RECEIPT_KEY = "file_v3_0015v_19de1df9-c64e-4be5-acaa-768748627bix";

/**
 * Text and a PDF sent in one Lark bubble — the post body captured live on
 * 2026-09-28. The file sits in the top-level `files` zone, outside the
 * paragraphs.
 */
function receiptPostEvent(): RawMessageEvent {
  const paragraphs = [[{ tag: "text", text: "【ご利用金額合計】 3,298 円", style: [] }]];
  return {
    sender: { sender_id: { open_id: "ou_sender" }, sender_type: "user" },
    message: {
      message_id: "om_1",
      create_time: "1790570857346",
      chat_id: "oc_dm",
      chat_type: "p2p",
      message_type: "post",
      content: JSON.stringify({
        title: "",
        content: paragraphs,
        content_v2: paragraphs,
        files: [{ file_key: RECEIPT_KEY, file_name: "Receipt-2150-2942.pdf", is_folder: false }],
      }),
    },
  };
}

describe("createLarkAttachmentHydrator", () => {
  it("the saved-path note reaches the agent turn, which core builds from the AST", async (t) => {
    // 2026-10-26: since core 1.75 the turn is stringifyMarkdown(formatted);
    // rewriting only `text` left the agent with the raw <file/> tag, so it
    // re-downloaded through lark-cli — as a different app, which Lark refuses.
    const { root } = await harness(t, {
      bytes: Buffer.from("id,name\n1,a\n"),
      contentType: "text/csv",
      filename: () => "__Leads_2026-10-18.csv",
    });
    const text = '<file key="file_v3_0016r_5be7" name="機材無償キャンペーン_Leads_2026-10-18.csv"/>';
    const msg: HydratableMessage = { ...message(text), formatted: parseMarkdown(text) };

    await hydrator()(msg);

    const turn = stringifyMarkdown(msg.formatted as never).trim();
    assert.equal(turn, msg.text);
    assert.match(turn, /^\[file received and saved to workspace path: lark-inbound\/om_1\/[^\s]*_Leads_2026-10-18\.csv \(text\/csv, 12 bytes\) — read it from there/);
    assert.doesNotMatch(turn, /<file|\\_/);
    const saved = turn.match(/workspace path: (\S+\.csv)/)![1]!;
    assert.equal(readFileSync(join(root, "agents", "test", saved), "utf8"), "id,name\n1,a\n");
  });

  it("hands the model the Drive copy by URL, untouched, and keeps the original on disk", async (t) => {
    // Well past the inline budget: on the old lane this would have been
    // re-encoded down to 400KB. Here nothing is re-encoded — the model gets a
    // URL to the very bytes Lark delivered.
    const bytes = Buffer.alloc(600 * 1024, 7);
    const { root } = await harness(t, { bytes });
    const msg = message("![image](img_v3_receipt)\n2026/09/06");

    await hydrator()(msg);

    assert.equal(msg.attachments.length, 1);
    const att = msg.attachments[0]!;
    assert.equal(att.type, "image");
    assert.equal(att.mimeType, "image/jpeg");
    assert.equal(att.name, "img_v3_receipt.jpg");
    assert.equal(att.size, bytes.byteLength);
    assert.equal(
      att.url,
      `${CP}/api/attachments/obj-img_v3_receipt.jpg?exp=1&u=owner&t=tenant&sig=s`,
    );
    assert.equal(att.fetchData, undefined, "core would base64 fetchData in preference to url");
    assert.equal(
      msg.text,
      "[attached: img_v3_receipt.jpg — original file saved to workspace path: lark-inbound/om_1/img_v3_receipt.jpg" +
        ` — saved to Drive (agent computer sign-in required): ${CP}/api/drive/objects/obj-img_v3_receipt.jpg/preview]\n2026/09/06`,
    );
    assert.doesNotMatch(msg.text, /reduced resolution/);
    const saved = join(root, "agents", "test", "lark-inbound", "om_1", "img_v3_receipt.jpg");
    assert.deepEqual(readFileSync(saved), bytes, "the ORIGINAL bytes land in the workspace");
  });

  it("falls back to inlining a capped copy when the Drive copy has no URL", async (t) => {
    const bytes = Buffer.from("small-jpeg");
    await harness(t, { bytes, mint: (safeName) => ({ objectId: `obj-${safeName}`, modelUrl: null }) });
    const msg = message("![image](img_v3_a)");

    await hydrator()(msg);

    const att = msg.attachments[0]!;
    assert.equal(att.url, undefined);
    assert.deepEqual(await att.fetchData!(), bytes, "in budget, so the original is inlined as-is");
    assert.match(msg.text, /saved to Drive \(agent computer sign-in required\)/);
    assert.doesNotMatch(msg.text, /reduced resolution/);
  });

  it("gives the whole budget to the one image that has to be inlined", async (t) => {
    // 2026-09-14: a Lark message carried three images, two of which got Drive
    // copies and went out as URL parts costing nothing. The third lost its
    // presign to a 500 and had to be inlined — and was squeezed into a third
    // of a budget it had entirely to itself, two shrink steps below what it
    // needed. The share belongs to the attachments that actually spend it.
    const bytes = Buffer.alloc(200 * 1024, 9);
    await harness(t, {
      bytes,
      mint: (safeName) => ({
        objectId: `obj-${safeName}`,
        // Only the middle one fails, so order can't be what saves it.
        modelUrl: safeName.startsWith("img_v3_b")
          ? null
          : `${CP}/api/attachments/obj-${safeName}?exp=1&u=owner&t=tenant&sig=s`,
      }),
    });
    const msg = message("![a](img_v3_a)\n![b](img_v3_b)\n![c](img_v3_c)");

    await hydrator()(msg);

    assert.equal(msg.attachments.length, 3);
    const inlined = msg.attachments[1]!;
    assert.equal(inlined.url, undefined, "this is the one with no Drive URL");
    assert.deepEqual(
      await inlined.fetchData!(),
      bytes,
      "200KB fits the full 400KB budget untouched; split three ways it would not have",
    );
    assert.doesNotMatch(msg.text, /reduced resolution/);
    assert.doesNotMatch(msg.text, /carries several files/);
  });

  it("keeps the sender's order under concurrency and notes what falls past the ceiling", async (t) => {
    const total = MAX_ATTACHMENTS_PER_MESSAGE + 2;
    const keys = Array.from({ length: total - 1 }, (_, i) => `img_v3_k${String(i).padStart(2, "0")}`);
    keys.push("file_v3_last");
    // The first resource is the slowest download by far: with four in flight
    // it finishes long after its neighbours, and must still come first.
    await harness(t, { delayMs: (key) => (key === keys[0] ? 60 : 0) });
    const text = keys
      .map((key) => (key.startsWith("file_") ? `[doc](${key})` : `![image](${key})`))
      .join("\n");
    const msg = message(text);

    await hydrator()(msg);

    const handled = keys.slice(0, MAX_ATTACHMENTS_PER_MESSAGE);
    assert.deepEqual(
      msg.attachments.map((a) => a.name),
      handled.map((key) => `${key}.jpg`),
      "attachments follow the order the sender put them in",
    );
    for (const key of handled) {
      assert.match(msg.text, new RegExp(`\\[attached: ${key}\\.jpg — original file saved`));
    }
    const skipped = keys.slice(MAX_ATTACHMENTS_PER_MESSAGE);
    assert.equal(skipped.length, 2);
    for (const key of skipped) {
      assert.doesNotMatch(msg.text, new RegExp(key), "a raw key would send the agent hunting for it");
    }
    assert.match(
      msg.text,
      new RegExp(
        `\\[image not processed — this message carried ${total} files and only the first ${MAX_ATTACHMENTS_PER_MESSAGE} were handled; ask the sender to resend it in a message of its own\\]`,
      ),
    );
    assert.match(msg.text, /\[file not processed — this message carried/);
  });

  it("does nothing to a message without resource keys", async (t) => {
    const { calls } = await harness(t);
    const msg = message("just words");
    await hydrator()(msg);
    assert.equal(msg.text, "just words");
    assert.equal(calls.length, 0);
  });

  it("attaches a file sent under a post's text, as the adapter's normalizer renders it", async (t) => {
    // 2026-09-28: a card-charge notice typed with its PDF receipt attached in
    // the same bubble. The old normalizer rendered the text lines and dropped
    // the attachment zone, so the agent answered that no receipt had been
    // sent. This runs the adapter's real normalizer on that payload, so an
    // SDK that stops rendering the zone fails here.
    const normalized = await normalize(receiptPostEvent(), {
      botIdentity: { openId: "ou_bot", name: "bot" },
    });
    assert.match(normalized.content, new RegExp(`<file key="${RECEIPT_KEY}" name="Receipt-2150-2942\\.pdf"/>`));

    const bytes = Buffer.from("%PDF-1.7 receipt");
    const { root, calls } = await harness(t, {
      bytes,
      contentType: "application/pdf",
      filename: () => null,
    });
    const msg = message(normalized.content);

    await hydrator()(msg);

    assert.ok(
      calls.some((c) => c.url.endsWith(`/messages/om_1/resources/${RECEIPT_KEY}?type=file`)),
      "downloaded as a message resource of the post itself",
    );
    assert.equal(msg.attachments.length, 1);
    const att = msg.attachments[0]!;
    assert.equal(att.type, "file");
    assert.equal(att.mimeType, "application/pdf");
    assert.equal(att.name, "Receipt-2150-2942.pdf", "named from the zone entry when Lark sends no filename");
    assert.equal(att.url, `${CP}/api/attachments/obj-Receipt-2150-2942.pdf?exp=1&u=owner&t=tenant&sig=s`);
    assert.equal(
      msg.text,
      "【ご利用金額合計】 3,298 円\n" +
        "[attached: Receipt-2150-2942.pdf — original file saved to workspace path: lark-inbound/om_1/Receipt-2150-2942.pdf" +
        ` — saved to Drive (agent computer sign-in required): ${CP}/api/drive/objects/obj-Receipt-2150-2942.pdf/preview]`,
    );
    const saved = join(root, "agents", "test", "lark-inbound", "om_1", "Receipt-2150-2942.pdf");
    assert.deepEqual(readFileSync(saved), bytes);
  });

  it("replaces a whole <file/> tag, even with quotes and > in the name", async (t) => {
    // Swapping only the key once produced `<file key="[attached: …]" name="…"/>`.
    await harness(t, { contentType: "application/pdf", filename: () => null });
    const msg = message('<file key="file_v3_doc" name="Q3 &quot;final&quot; > draft.pdf"/>');

    await hydrator()(msg);

    assert.equal(msg.attachments[0]?.name, 'Q3 "final" > draft.pdf');
    assert.match(msg.text, /^\[attached: Q3 "final" > draft\.pdf — original file saved to workspace path: /);
    assert.doesNotMatch(msg.text, /<file|file_v3_doc"/);
  });

  it("leaves a shared folder alone instead of trying to download it", async (t) => {
    const { calls } = await harness(t);
    const msg = message('see <folder key="file_v3_dir" name="Specs"/>');

    await hydrator()(msg);

    assert.equal(msg.text, 'see <folder key="file_v3_dir" name="Specs"/>');
    assert.equal(msg.attachments.length, 0);
    assert.equal(calls.length, 0);
  });
});
