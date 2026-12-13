/**
 * Converting old messages to file pointers, and giving the space back, on a
 * real LibSQL chat database laid out the way Mastra writes it.
 */
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import { createClient } from "@libsql/client";
import type { MastraCompositeStore } from "@mastra/core/storage";
import { LibSQLStore } from "@mastra/libsql";

import { compactChatStore } from "./chat-store-compact.js";
import { FILE_REF_NOTE, FILE_REFS_KEY, fileRefsByToolCall, loadFileRef, parseStoredFileRef } from "./file-ref.js";
import { convertStoredFileBytes, FILE_REF_CONVERT_VERSION } from "./file-ref-convert.js";

const KB = 1024;
const THREAD = "thread-1";
const USER = "person@example.com";

type Part = Record<string, unknown>;

/** A file-tool call on a picture as a version before 0.286.0 saved it: the bytes twice. */
function oldRead(path: string, bytes: Buffer, callId: string): Part {
  const data = bytes.toString("base64");
  const header = `${path} (${bytes.length} bytes, image/png)`;
  return {
    type: "tool-invocation",
    toolInvocation: {
      state: "result",
      toolCallId: callId,
      toolName: "mastra_workspace_read_file",
      args: { path },
      result: { __workspaceMedia: true, text: header, mediaType: "image/png", data },
    },
    providerMetadata: {
      mastra: {
        modelOutput: {
          type: "content",
          value: [
            { type: "text", text: header },
            { type: "media", data, mediaType: "image/png" },
          ],
        },
      },
    },
  };
}

describe("converting old messages and compacting the chat database", () => {
  let root: string;
  let dbPath: string;
  let agentRoot: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "mastra-runtime-convert-"));
    agentRoot = join(root, "agents", "reader");
    await mkdir(join(agentRoot, "pages"), { recursive: true });
    await mkdir(join(root, "agents", "someone-else"), { recursive: true });
    await mkdir(join(root, "data"), { recursive: true });
    dbPath = join(root, "data", "mastra.db");
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  /** Saves messages through Mastra's own store, as the old version did, and closes it. */
  async function saveOld(messages: Array<{ id: string; role: string; parts: Part[] }>): Promise<void> {
    const store = new LibSQLStore({ id: `convert-${randomUUID()}`, url: `file:${dbPath}` });
    await store.init();
    const memory = await (store as unknown as MastraCompositeStore).getStore("memory");
    if (!memory) throw new Error("no memory store");
    const now = new Date(Date.now() - 86_400_000);
    await memory.saveThread({ thread: { id: THREAD, title: "t", resourceId: USER, createdAt: now, updatedAt: now } });
    await memory.saveMessages({
      messages: messages.map((message, index) => ({
        id: message.id,
        role: message.role,
        threadId: THREAD,
        resourceId: USER,
        createdAt: new Date(now.getTime() + index),
        content: { format: 2, parts: message.parts },
      })) as never,
    });
    (store as unknown as { client: { close: () => void } }).client.close();
  }

  async function storedContent(): Promise<Map<string, string>> {
    const db = createClient({ url: `file:${dbPath}` });
    try {
      const { rows } = await db.execute("SELECT id, content FROM mastra_messages ORDER BY createdAt");
      return new Map(rows.map((row) => [String(row.id), String(row.content)]));
    } finally {
      db.close();
    }
  }

  it("turns a picture whose file is still on disk into a pointer, and leaves everything else", async () => {
    const page = randomBytes(300 * KB);
    const changed = randomBytes(200 * KB);
    const attached = randomBytes(200 * KB);
    await writeFile(join(agentRoot, "pages/p1.png"), page);
    await writeFile(join(agentRoot, "pages/p2.png"), randomBytes(200 * KB));
    await saveOld([
      { id: "m-user", role: "user", parts: [{ type: "file", mimeType: "image/png", data: `data:image/png;base64,${attached.toString("base64")}` }] },
      {
        id: "m-agent",
        role: "assistant",
        parts: [
          { type: "text", text: "Reading the pages." },
          oldRead("pages/p1.png", page, "call_p1"),
          // The file was overwritten after it was read: these bytes are only in the chat.
          oldRead("pages/p2.png", changed, "call_p2"),
        ],
      },
      { id: "m-small", role: "assistant", parts: [{ type: "text", text: "Done." }] },
    ]);
    const before = await storedContent();

    const outcome = await convertStoredFileBytes(dbPath, root);

    assert.equal(outcome.status, "converted");
    assert.ok(outcome.status === "converted" && outcome.complete);
    assert.equal(outcome.status === "converted" && outcome.messages, 1);
    assert.equal(outcome.status === "converted" && outcome.files, 1);
    assert.equal(outcome.status === "converted" && outcome.kept, 1);

    const after = await storedContent();
    assert.equal(after.get("m-user"), before.get("m-user"), "a person's attachment is untouched");
    assert.equal(after.get("m-small"), before.get("m-small"));
    const content = JSON.parse(after.get("m-agent")!) as { parts: Part[] };
    assert.equal(content.parts.length, 3);
    assert.deepEqual(content.parts[0], { type: "text", text: "Reading the pages." });

    const converted = JSON.stringify(content.parts[1]);
    assert.ok(!converted.includes(page.toString("base64").slice(0, 256)));
    assert.ok(converted.includes(FILE_REF_NOTE));
    const refs = fileRefsByToolCall([{ content }]);
    const ref = refs.get("call_p1")![0]!;
    assert.equal(ref.path, "agents/reader/pages/p1.png");
    assert.equal(ref.sha256, createHash("sha256").update(page).digest("hex"));
    assert.equal(ref.entry, 1);
    assert.equal(await loadFileRef(root, ref), page.toString("base64"), "the pointer leads back to the same bytes");

    assert.ok(JSON.stringify(content.parts[2]).includes(changed.toString("base64")), "the changed file's bytes stay");
    assert.equal(refs.has("call_p2"), false);
  });

  it("is done once: the marker is written and later starts only read it", async () => {
    const page = randomBytes(300 * KB);
    await writeFile(join(agentRoot, "pages/p1.png"), page);
    await saveOld([{ id: "m1", role: "assistant", parts: [oldRead("pages/p1.png", page, "call_p1")] }]);

    await convertStoredFileBytes(dbPath, root);
    const marker = JSON.parse(await readFile(`${dbPath}.file-refs.json`, "utf8")) as Record<string, unknown>;

    assert.equal(marker.version, FILE_REF_CONVERT_VERSION);
    assert.equal(marker.files, 1);
    assert.deepEqual(await convertStoredFileBytes(dbPath, root), { status: "done-before" });
  });

  it("stops when its time is up and carries on at the next start", async () => {
    const pages = [randomBytes(200 * KB), randomBytes(200 * KB)];
    await writeFile(join(agentRoot, "pages/a.png"), pages[0]!);
    await writeFile(join(agentRoot, "pages/b.png"), pages[1]!);
    await saveOld([
      { id: "m1", role: "assistant", parts: [oldRead("pages/a.png", pages[0]!, "call_a")] },
      { id: "m2", role: "assistant", parts: [oldRead("pages/b.png", pages[1]!, "call_b")] },
    ]);

    const first = await convertStoredFileBytes(dbPath, root, { budgetMs: -1 });
    assert.ok(first.status === "converted" && !first.complete && first.messages === 0);
    await assert.rejects(stat(`${dbPath}.file-refs.json`), "no marker until it finishes");

    const second = await convertStoredFileBytes(dbPath, root);
    assert.ok(second.status === "converted" && second.complete && second.messages === 2);
  });

  it("finds a file in a Project through the path the tool wrote", async () => {
    const chart = randomBytes(200 * KB);
    await mkdir(join(root, "projects", "p-1"), { recursive: true });
    await writeFile(join(root, "projects", "p-1", "chart.png"), chart);
    await saveOld([{ id: "m1", role: "assistant", parts: [oldRead("../../projects/p-1/chart.png", chart, "call_c")] }]);

    await convertStoredFileBytes(dbPath, root);

    const content = JSON.parse((await storedContent()).get("m1")!);
    assert.equal(fileRefsByToolCall([{ content }]).get("call_c")![0]!.path, "projects/p-1/chart.png");
  });

  it("never points outside the data root, even when the bytes match", async () => {
    const outside = await mkdtemp(join(tmpdir(), "mastra-runtime-convert-outside-"));
    try {
      const secret = randomBytes(200 * KB);
      await writeFile(join(outside, "secret.png"), secret);
      const escape = join("..", "..", "..", "..", outside, "secret.png");
      await saveOld([{ id: "m1", role: "assistant", parts: [oldRead(escape, secret, "call_s")] }]);
      const before = await storedContent();

      const outcome = await convertStoredFileBytes(dbPath, root);

      assert.ok(outcome.status === "converted" && outcome.files === 0 && outcome.kept === 1);
      assert.deepEqual(await storedContent(), before);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it("marks a new computer done without a database", async () => {
    assert.deepEqual(await convertStoredFileBytes(dbPath, root), { status: "done-before" });
  });

  it("gives the freed space back to the disk, and the store still reads every message", async () => {
    const pages = Array.from({ length: 6 }, () => randomBytes(400 * KB));
    for (const [index, page] of pages.entries()) await writeFile(join(agentRoot, `pages/p${index}.png`), page);
    await saveOld(
      pages.map((page, index) => ({
        id: `m${index}`,
        role: "assistant",
        parts: [oldRead(`pages/p${index}.png`, page, `call_${index}`), { type: "text", text: `page ${index}` }],
      })),
    );
    await convertStoredFileBytes(dbPath, root);
    const sizeBefore = (await stat(dbPath)).size;

    const outcome = await compactChatStore(dbPath, { minFreeBytes: 1 * KB, minFreeShare: 0.25 });

    assert.equal(outcome.status, "compacted", JSON.stringify(outcome));
    const sizeAfter = (await stat(dbPath)).size;
    assert.ok(sizeAfter < sizeBefore / 4, `${sizeBefore} -> ${sizeAfter} bytes`);

    // Mastra opens the compacted file as before and reads every message back.
    const store = new LibSQLStore({ id: `reopen-${randomUUID()}`, url: `file:${dbPath}` });
    await store.init();
    const memory = await (store as unknown as MastraCompositeStore).getStore("memory");
    const { messages } = await memory!.listMessages({ threadId: THREAD, perPage: false });
    assert.equal(messages.length, 6);
    const refs = fileRefsByToolCall(messages);
    assert.equal(refs.size, 6);
    for (const [index, page] of pages.entries()) {
      assert.equal(await loadFileRef(root, refs.get(`call_${index}`)![0]!), page.toString("base64"));
    }
    const { rows } = await (store as unknown as { client: { execute: (q: string) => Promise<{ rows: unknown[] }> } }).client.execute(
      "PRAGMA journal_mode",
    );
    assert.deepEqual(Object.values(rows[0] as object), ["wal"]);
    (store as unknown as { client: { close: () => void } }).client.close();
  });

  it("leaves a database with little free space alone", async () => {
    await saveOld([{ id: "m1", role: "assistant", parts: [{ type: "text", text: "hello" }] }]);
    const before = await storedContent();

    const outcome = await compactChatStore(dbPath);

    assert.equal(outcome.status, "skipped");
    assert.deepEqual(await storedContent(), before);
    await assert.rejects(stat(`${dbPath}.compact`), "no copy was made");
  });

  it("keeps the original when the copy cannot be made, and does not retry at the same size", async () => {
    const pages = Array.from({ length: 4 }, () => randomBytes(400 * KB));
    for (const [index, page] of pages.entries()) await writeFile(join(agentRoot, `pages/p${index}.png`), page);
    await saveOld(pages.map((page, index) => ({ id: `m${index}`, role: "assistant", parts: [oldRead(`pages/p${index}.png`, page, `c${index}`)] })));
    await convertStoredFileBytes(dbPath, root);
    // Something in the copy's place that cannot be replaced: VACUUM INTO fails.
    await mkdir(`${dbPath}.compact/inside`, { recursive: true });
    const before = await storedContent();

    const failed = await compactChatStore(dbPath, { minFreeBytes: 1 * KB });
    assert.equal(failed.status, "abandoned", JSON.stringify(failed));
    assert.deepEqual(await storedContent(), before, "the original is untouched");

    await rm(`${dbPath}.compact`, { recursive: true, force: true });
    const again = await compactChatStore(dbPath, { minFreeBytes: 1 * KB });
    assert.equal(again.status, "skipped");
    assert.ok(again.status === "skipped" && /failed before/.test(again.reason));
  });

  it("reads only well-formed pointers back from a converted message", async () => {
    const page = randomBytes(200 * KB);
    await writeFile(join(agentRoot, "pages/p.png"), page);
    await saveOld([{ id: "m1", role: "assistant", parts: [oldRead("pages/p.png", page, "call_p")] }]);
    await convertStoredFileBytes(dbPath, root);

    const content = JSON.parse((await storedContent()).get("m1")!) as { parts: Array<{ providerMetadata: { mastra: Record<string, unknown> } }> };
    const stored = content.parts[0]!.providerMetadata.mastra[FILE_REFS_KEY] as unknown[];
    assert.equal(stored.length, 1);
    assert.ok(parseStoredFileRef(stored[0]));
  });
});
