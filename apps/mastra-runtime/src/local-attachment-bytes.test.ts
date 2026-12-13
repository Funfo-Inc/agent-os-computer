import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { Agent } from "@mastra/core/agent";
import type { ProcessLLMRequestArgs } from "@mastra/core/processors";
import { RequestContext } from "@mastra/core/request-context";
import { LibSQLStore } from "@mastra/libsql";
import { Memory } from "@mastra/memory";
import { MockLanguageModelV3 } from "ai/test";

import type { RawAttachmentRecord } from "./attachment-staging.js";
import {
  LocalAttachmentBytes,
  fetchLocalAttachment,
  localFileStoreUrl,
} from "./local-attachment-bytes.js";
import { resolveWorkspaceIdentity } from "./workspace-scope.js";

type Prompt = ProcessLLMRequestArgs["prompt"];

const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489", "hex");
/** What the file store serves for `/drive/photo`: not the staged bytes, so a test can tell the two sources apart. */
const SERVED = Buffer.concat([PNG, Buffer.from("served")]);
/** The smaller copy the control plane made of a picture over a provider's limits. */
const MODEL_COPY = Buffer.concat([Buffer.from("ffd8ffe000104a464946", "hex"), Buffer.from("model copy")]);
const fetched: string[] = [];
const roots: string[] = [];
let server: Server;
let origin = "";

before(async () => {
  // Stands in for the local file store (Kong + Storage at 127.0.0.1:55331).
  server = createServer((req, res) => {
    fetched.push(req.url ?? "");
    const url = new URL(req.url ?? "/", "http://x");
    if (url.pathname === "/storage/v1/s3/bucket/drive/photo" && url.searchParams.get("X-Amz-Signature") === "fresh") {
      res.writeHead(200, { "content-type": "image/png", "content-length": String(SERVED.length) });
      res.end(SERVED);
    } else if (url.pathname === "/storage/v1/s3/bucket/drive-renditions/big/model.jpg" && url.searchParams.get("X-Amz-Signature") === "this-turn") {
      res.writeHead(200, { "content-type": "image/jpeg", "content-length": String(MODEL_COPY.length) });
      res.end(MODEL_COPY);
    } else if (url.pathname === "/storage/v1/s3/bucket/drive/renewed" && url.searchParams.get("X-Amz-Signature") === "this-turn") {
      // A file whose only working link is the one this turn's manifest carries.
      res.writeHead(200, { "content-type": "image/png", "content-length": String(SERVED.length) });
      res.end(SERVED);
    } else if (url.pathname === "/storage/v1/s3/bucket/drive/unsized") {
      res.writeHead(200, { "content-type": "image/png" });
      res.end(Buffer.alloc(64, 1));
    } else if (url.pathname === "/storage/v1/s3/bucket/drive/moved") {
      res.writeHead(302, { location: `${origin}/storage/v1/s3/bucket/drive/photo?X-Amz-Signature=fresh` });
      res.end();
    } else {
      // An expired or wrong signature, or a file that is gone.
      res.writeHead(403, { "content-type": "application/xml" });
      res.end("<Error><Code>SignatureDoesNotMatch</Code></Error>");
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await Promise.all(roots.map((root) => rm(root, { recursive: true, force: true })));
});

function link(id: string, signature = "fresh", filename = `${id}.png`): string {
  const disposition = encodeURIComponent(`attachment; filename="${filename}"`);
  return `${origin}/storage/v1/s3/bucket/drive/${id}?X-Amz-Expires=604800&response-content-disposition=${disposition}&X-Amz-Signature=${signature}`;
}
const picture = (id: string, signature = "fresh") => ({ type: "file", mediaType: "image/png", data: new URL(link(id, signature)) });
/** The link to a picture's model copy, as the control plane signs it (src/lib/chat/attachments.ts). */
function modelCopyLink(id: string, signature = "this-turn"): string {
  return `${origin}/storage/v1/s3/bucket/drive-renditions/${id}/model.jpg?X-Amz-Expires=604800&X-Amz-Signature=${signature}`;
}

/** One chat of one person, as the turn's request context describes it. */
async function setup(options: { maxRequestBytes?: number } = {}) {
  const root = await mkdtemp(join(tmpdir(), "local-attachment-"));
  roots.push(root);
  const context = new RequestContext();
  context.set("user_email", "owner@agent-os.local");
  context.set("session_id", "thread-1");
  const identity = resolveWorkspaceIdentity(context)!;
  const agentRoot = join(root, "agents", "office");
  const attachments: RawAttachmentRecord[] = [];
  context.set("attachments", attachments);
  const processor = new LocalAttachmentBytes({ root, slug: "office", maxRequestBytes: options.maxRequestBytes });
  /** Stages a file the way attachment-staging.ts does and lists it in the manifest, with this turn's fresh links. */
  const stage = async (id: string, bytes: Buffer = PNG) => {
    const path = join("users", identity.workspaceUser, "workspace", identity.threadId, "attachments", id, `${id}.png`);
    await mkdir(dirname(join(agentRoot, path)), { recursive: true });
    await writeFile(join(agentRoot, path), bytes);
    const record: RawAttachmentRecord = {
      drive_object_id: id, filename: `${id}.png`, mime_type: "image/png", size_bytes: bytes.length,
      download_url: link(id, "this-turn"), model_url: link(id, "this-turn"), staged_path: path,
    };
    attachments.push(record);
    return record;
  };
  const run = async (prompt: Prompt, state: Record<string, unknown> = {}): Promise<Prompt> => {
    const result = await processor.processLLMRequest({ prompt, state, requestContext: context } as unknown as ProcessLLMRequestArgs);
    return result && "prompt" in result && result.prompt ? result.prompt : prompt;
  };
  return { root, agentRoot, context, attachments, stage, run };
}

function userPrompt(...parts: unknown[]): Prompt {
  return [
    { role: "system", content: "Be helpful." },
    { role: "user", content: [{ type: "text", text: "what is this?" }, ...parts] },
  ] as Prompt;
}
function userParts(prompt: Prompt, nth = 0): Array<Record<string, unknown>> {
  const users = prompt.filter((message) => message.role === "user");
  return (users[nth]?.content ?? []) as unknown as Array<Record<string, unknown>>;
}
const bytesOf = (part: Record<string, unknown> | undefined) => Buffer.from(part!.data as Uint8Array);

test("only links into the local file store are followed", () => {
  assert.ok(localFileStoreUrl("http://127.0.0.1:55331/storage/v1/s3/agent-os-local/tenants/t/drive/d?X-Amz-Signature=x"));
  assert.ok(localFileStoreUrl(new URL("http://localhost:55321/storage/v1/object/sign/b/k")));
  assert.ok(localFileStoreUrl("http://[::1]:55331/storage/v1/s3/b/k"));
  // A public address is the provider's to fetch, as in the cloud.
  assert.equal(localFileStoreUrl("https://bucket.r2.cloudflarestorage.com/storage/v1/s3/b/k"), null);
  // Another service on the same computer is never read.
  assert.equal(localFileStoreUrl("http://127.0.0.1:8080/admin/active-runs"), null);
  assert.equal(localFileStoreUrl("http://127.0.0.1:3110/api/chat/attachments/x/preview"), null);
  assert.equal(localFileStoreUrl("http://127.0.0.1:55331/storage/v1/../../rest/v1/agents"), null);
  assert.equal(localFileStoreUrl("http://127.0.0.1:55331/storage/v1/%2e%2e/%2e%2e/rest/v1/agents"), null);
  assert.equal(localFileStoreUrl("http://192.168.64.2:55331/storage/v1/s3/b/k"), null);
  assert.equal(localFileStoreUrl("file:///storage/v1/s3/b/k"), null);
  assert.equal(localFileStoreUrl("iVBORw0KGgo="), null);
  assert.equal(localFileStoreUrl(new Uint8Array([1, 2])), null);
});

test("a picture is read from the copy staged in the chat's folder, without the link", async () => {
  const t = await setup();
  await t.stage("photo");
  fetched.length = 0;
  const remote = { type: "file", mediaType: "image/png", data: new URL("https://example.com/cat.png") };
  const prompt = userPrompt(picture("photo"), remote);
  const parts = userParts(await t.run(prompt));
  assert.equal(parts.length, 3);
  assert.deepEqual(parts[0], { type: "text", text: "what is this?" });
  assert.equal(parts[1]!.type, "file");
  assert.equal(parts[1]!.mediaType, "image/png");
  assert.deepEqual(bytesOf(parts[1]), PNG);
  assert.equal(parts[2], remote);
  assert.deepEqual(fetched, []);
  // The prompt it was given is not changed.
  assert.ok(userParts(prompt)[1]!.data instanceof URL);
});

test("a link older than its 7 days still gives the picture: the staged copy has no signature", async () => {
  const t = await setup();
  await t.stage("photo");
  fetched.length = 0;
  // The stored message carries the signature of the day it was sent.
  const parts = userParts(await t.run(userPrompt(picture("photo", "expired-last-month"))));
  assert.deepEqual(bytesOf(parts[1]), PNG);
  assert.deepEqual(fetched, []);
});

test("with no staged copy the link is read, and a wildcard type takes the served one", async () => {
  const t = await setup();
  const parts = userParts(await t.run(userPrompt({ type: "file", mediaType: "image/*", data: link("photo") })));
  assert.deepEqual(bytesOf(parts[1]), SERVED);
  assert.equal(parts[1]!.mediaType, "image/png");
});

test("a staged copy the agent deleted falls back to the link", async () => {
  const t = await setup();
  const record = await t.stage("photo");
  await rm(join(t.agentRoot, record.staged_path!));
  const parts = userParts(await t.run(userPrompt(picture("photo"))));
  assert.deepEqual(bytesOf(parts[1]), SERVED);
});

test("a picture over a provider's limits is sent as its smaller copy, never as the staged original", async () => {
  const t = await setup();
  const record = await t.stage("big", Buffer.alloc(4000, 7));
  record.model_url = modelCopyLink("big");
  fetched.length = 0;
  // A message from before the copy existed kept the link to the original.
  const old = userParts(await t.run(userPrompt(picture("big", "sent-last-month"))));
  assert.deepEqual(bytesOf(old[1]), MODEL_COPY);
  // The copy is another format than the message declared.
  assert.equal(old[1]!.mediaType, "image/jpeg");
  // A message sent since keeps the link to the copy, signed the day it was sent.
  const stale = { type: "file", mediaType: "image/jpeg", data: new URL(modelCopyLink("big", "sent-last-week")) };
  const recent = userParts(await t.run(userPrompt(stale)));
  assert.deepEqual(bytesOf(recent[1]), MODEL_COPY);
  assert.ok(fetched.every((url) => url.includes("/drive-renditions/big/") && url.includes("X-Amz-Signature=this-turn")));
});

test("both links of one picture are one read per turn", async () => {
  const t = await setup();
  const record = await t.stage("big", Buffer.alloc(4000, 7));
  record.model_url = modelCopyLink("big");
  fetched.length = 0;
  const prompt = [
    { role: "user", content: [{ type: "text", text: "first" }, picture("big", "sent-last-month")] },
    { role: "user", content: [{ type: "text", text: "again" }, { type: "file", mediaType: "image/jpeg", data: new URL(modelCopyLink("big", "sent-last-week")) }] },
  ] as unknown as Prompt;
  const out = await t.run(prompt);
  assert.deepEqual(bytesOf(userParts(out, 0)[1]), MODEL_COPY);
  assert.deepEqual(bytesOf(userParts(out, 1)[1]), MODEL_COPY);
  assert.equal(fetched.length, 1);
});

test("a smaller copy that cannot be read leaves that picture out, with its path, and older ones still go", async () => {
  const t = await setup();
  await t.stage("small", Buffer.alloc(40, 1));
  const big = await t.stage("gone", Buffer.alloc(4000, 7));
  big.model_url = modelCopyLink("gone");
  const prompt = [
    { role: "user", content: [{ type: "text", text: "first" }, picture("small")] },
    { role: "user", content: [{ type: "text", text: "second" }, picture("gone")] },
  ] as unknown as Prompt;
  const out = await t.run(prompt);
  assert.deepEqual(bytesOf(userParts(out, 0)[1]), Buffer.alloc(40, 1));
  assert.deepEqual(userParts(out, 1)[1], {
    type: "text",
    text: `[Attachment not included in this request to keep it small: gone.png. The file is at ${big.staged_path}.]`,
  });
});

test("with no staged copy, this turn's link is read before the one the message kept", async () => {
  const t = await setup();
  const record = await t.stage("renewed");
  await rm(join(t.agentRoot, record.staged_path!));
  fetched.length = 0;
  const parts = userParts(await t.run(userPrompt(picture("renewed", "expired-last-month"))));
  assert.deepEqual(bytesOf(parts[1]), SERVED);
  assert.deepEqual(fetched.map((url) => new URL(url, origin).searchParams.get("X-Amz-Signature")), ["this-turn"]);
});

test("a manifest cannot point the read outside its own attachment folder, also through a symlink", async () => {
  const t = await setup();
  const own = await t.stage("photo");
  const other = await t.stage("other", Buffer.from("PRIVATE"));
  const original = own.staged_path!;
  const unavailable = { type: "text", text: "[Attachment unavailable: photo.png]" };
  // The link is dead here, so anything but the note means the wrong file was read.
  own.staged_path = other.staged_path;
  assert.deepEqual(userParts(await t.run(userPrompt(picture("photo", "expired"))))[1], unavailable);
  own.staged_path = original;
  await rm(join(t.agentRoot, original));
  await symlink(join(t.agentRoot, other.staged_path!), join(t.agentRoot, original));
  assert.deepEqual(userParts(await t.run(userPrompt(picture("photo", "expired"))))[1], unavailable);
  own.staged_path = "../../outside.png";
  assert.deepEqual(userParts(await t.run(userPrompt(picture("photo", "expired"))))[1], unavailable);
});

test("a picture that cannot be read either way becomes a line naming it, not a failed reply", async () => {
  const t = await setup();
  const gone = userParts(await t.run(userPrompt({ type: "file", mediaType: "image/png", data: new URL(link("gone", "x", "receipt.png")) })));
  assert.deepEqual(gone[1], { type: "text", text: "[Attachment unavailable: receipt.png]" });
  const named = userParts(await t.run(userPrompt({ type: "file", mediaType: "image/png", filename: "scan.png", data: new URL(link("gone")) })));
  assert.deepEqual(named[1], { type: "text", text: "[Attachment unavailable: scan.png]" });
});

test("a redirect is not followed", async () => {
  assert.equal(await fetchLocalAttachment(new URL(link("moved")), 1024), null);
});

test("one request carries a limited size of pictures, newest first, and says where the others are", async () => {
  const t = await setup({ maxRequestBytes: 100 });
  const oldest = await t.stage("oldest", Buffer.alloc(40, 1));
  const middle = await t.stage("middle", Buffer.alloc(40, 2));
  await t.stage("newest", Buffer.alloc(40, 3));
  const prompt = [
    { role: "user", content: [{ type: "text", text: "first" }, picture("oldest")] },
    { role: "assistant", content: [{ type: "text", text: "ok" }] },
    { role: "user", content: [{ type: "text", text: "second" }, picture("middle")] },
    { role: "assistant", content: [{ type: "text", text: "ok" }] },
    { role: "user", content: [{ type: "text", text: "third" }, picture("newest")] },
  ] as unknown as Prompt;
  const out = await t.run(prompt);
  assert.deepEqual(userParts(out, 0)[1], {
    type: "text",
    text: `[Attachment not included in this request to keep it small: oldest.png. The file is at ${oldest.staged_path}.]`,
  });
  assert.deepEqual(bytesOf(userParts(out, 1)[1]), Buffer.alloc(40, 2));
  assert.deepEqual(bytesOf(userParts(out, 2)[1]), Buffer.alloc(40, 3));
  assert.ok(middle.staged_path);
});

test("a picture too big for any request is left out by itself; older ones that fit still go", async () => {
  const t = await setup({ maxRequestBytes: 100 });
  await t.stage("small", Buffer.alloc(40, 1));
  const huge = await t.stage("huge", Buffer.alloc(500, 2));
  const prompt = [
    { role: "user", content: [{ type: "text", text: "first" }, picture("small")] },
    { role: "user", content: [{ type: "text", text: "second" }, picture("huge")] },
  ] as unknown as Prompt;
  const out = await t.run(prompt);
  assert.deepEqual(bytesOf(userParts(out, 0)[1]), Buffer.alloc(40, 1));
  assert.deepEqual(userParts(out, 1)[1], {
    type: "text",
    text: `[Attachment not included in this request to keep it small: huge.png. The file is at ${huge.staged_path}.]`,
  });
});

test("a link's size counts toward the limit too, also when the file store does not say it up front", async () => {
  const t = await setup({ maxRequestBytes: 50 });
  const out = userParts(await t.run(userPrompt(picture("unsized"))));
  assert.deepEqual(out[1], { type: "text", text: "[Attachment not included in this request to keep it small: unsized.png.]" });
});

test("a linked file the store says is too big for any request is left out by itself", async () => {
  const t = await setup({ maxRequestBytes: 30 });
  await t.stage("small", Buffer.alloc(20, 1));
  const prompt = [
    { role: "user", content: [{ type: "text", text: "first" }, picture("small")] },
    // No staged copy: read over its link, which declares more than a request holds.
    { role: "user", content: [{ type: "text", text: "second" }, picture("photo")] },
  ] as unknown as Prompt;
  const out = await t.run(prompt);
  assert.deepEqual(bytesOf(userParts(out, 0)[1]), Buffer.alloc(20, 1));
  assert.deepEqual(userParts(out, 1)[1], { type: "text", text: "[Attachment not included in this request to keep it small: photo.png.]" });
});

test("each file is read once per turn, across the turn's model calls and its repeats in the chat", async () => {
  const t = await setup();
  fetched.length = 0;
  const state: Record<string, unknown> = {};
  // The same picture sent twice (a retry) carries two signatures and is one file.
  await t.run(userPrompt(picture("photo"), picture("photo", "fresh")), state);
  const second = userParts(await t.run(userPrompt(picture("photo")), state));
  assert.deepEqual(bytesOf(second[1]), SERVED);
  assert.equal(fetched.filter((url) => url.includes("/drive/photo")).length, 1);
});

test("a prompt with no local picture is returned untouched, and assistant messages are left alone", async () => {
  const t = await setup();
  const prompt = [
    { role: "user", content: [{ type: "text", text: "hello" }, { type: "file", mediaType: "image/png", data: new URL("https://example.com/cat.png") }] },
    { role: "assistant", content: [{ type: "file", mediaType: "image/png", data: new URL(link("photo")) }] },
  ] as unknown as Prompt;
  assert.equal(await t.run(prompt), prompt);
});

test("through Mastra: the model gets the bytes on every turn and memory keeps the link", async () => {
  const t = await setup();
  await t.stage("photo");
  const storage = new LibSQLStore({ id: "local-attachment-bytes", url: ":memory:" });
  const memory = new Memory({ storage, options: { lastMessages: 20, semanticRecall: false, generateTitle: false } });
  const prompts: Prompt[] = [];
  const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } };
  const model = new MockLanguageModelV3({
    provider: "openai.responses",
    modelId: "gpt-6.2-astra",
    // What OpenAI's provider says: any http(s) picture link is fetched by OpenAI.
    supportedUrls: { "image/*": [/^https?:\/\/.*$/] },
    doStream: async (options) => {
      prompts.push(options.prompt as Prompt);
      return { stream: new ReadableStream({ start(controller) {
        controller.enqueue({ type: "stream-start", warnings: [] });
        controller.enqueue({ type: "text-start", id: "reply" });
        controller.enqueue({ type: "text-delta", id: "reply", delta: "A form." });
        controller.enqueue({ type: "text-end", id: "reply" });
        controller.enqueue({ type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage });
        controller.close();
      } }) };
    },
  });
  const agent = new Agent({
    id: "office", name: "Office", instructions: "Help.", model: model as never, memory,
    inputProcessors: [new LocalAttachmentBytes({ root: t.root, slug: "office" })],
  });
  const options = { requestContext: t.context, memory: { thread: "thread-1", resource: "owner" } };
  // A Buffer has already become `{ type: "Buffer", data: [...] }` when the replacer sees it.
  const sent = (prompt: Prompt) => JSON.stringify(prompt, (_key, value) =>
    value instanceof Uint8Array ? `<${value.byteLength} bytes>`
      : value?.type === "Buffer" && Array.isArray(value.data) ? `<${value.data.length} bytes>` : value);

  const turn = await agent.stream(
    [{ role: "user", content: [{ type: "text", text: "i have this since may 22 2026" }, { type: "image", image: link("photo", "sent-today"), mediaType: "image/png" }] }],
    options,
  );
  await turn.consumeStream();
  assert.equal(prompts.length, 1);
  assert.doesNotMatch(sent(prompts[0]!), /127\.0\.0\.1/);
  assert.match(sent(prompts[0]!), new RegExp(`<${PNG.length} bytes>`));

  // The next message replays the picture from history, where it is a link.
  const followup = await agent.stream("and what should I write in it?", options);
  await followup.consumeStream();
  assert.equal(prompts.length, 2);
  assert.doesNotMatch(sent(prompts[1]!), /127\.0\.0\.1/);
  assert.match(sent(prompts[1]!), new RegExp(`<${PNG.length} bytes>`));

  const stored = JSON.stringify((await memory.recall({ threadId: "thread-1", resourceId: "owner" })).messages);
  assert.match(stored, /\/storage\/v1\/s3\/bucket\/drive\/photo/);
  assert.doesNotMatch(stored, /iVBORw0KGgo/);
  await storage.close();
});
