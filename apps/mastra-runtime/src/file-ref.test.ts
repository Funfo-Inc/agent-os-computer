import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdir, mkdtemp, rm, stat, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";

import {
  FILE_REF_NOTE,
  FILE_REFS_KEY,
  fileRefsByToolCall,
  loadFileRef,
  messagesWithFileRefs,
  noteFileRead,
  parseStoredFileRef,
  resetFileReads,
  type StoredFileRef,
} from "./file-ref.js";
import { INLINE_BINARY_MIN_CHARS } from "./inline-binary.js";

type Part = Record<string, unknown>;
type Message = { id: string; role: string; content: { format: 2; parts: Part[] } };

const KB = 1024;

/** A finished file-tool call on a picture, as core hands it to the store: the bytes twice. */
function readPicture(id: string, bytes: Buffer, mediaType = "image/png"): Part {
  const data = bytes.toString("base64");
  const header = `pages/${id}.png (${bytes.length} bytes, ${mediaType})`;
  return {
    type: "tool-invocation",
    toolInvocation: {
      state: "result",
      toolCallId: `call_${id}`,
      toolName: "mastra_workspace_read_file",
      args: { path: `pages/${id}.png` },
      result: { __workspaceMedia: true, text: header, mediaType, data },
    },
    providerMetadata: {
      openai: { itemId: "fc_1" },
      mastra: {
        createdAt: 1,
        modelOutput: {
          type: "content",
          value: [
            { type: "text", text: header },
            { type: "media", data, mediaType },
          ],
        },
      },
    },
  };
}

function message(id: string, parts: Part[], role = "assistant"): Message {
  return { id, role, content: { format: 2, parts } };
}

function refsOf(part: Part): StoredFileRef[] {
  const mastra = (part.providerMetadata as { mastra: Record<string, unknown> }).mastra;
  return mastra[FILE_REFS_KEY] as StoredFileRef[];
}

describe("a file an agent read is saved as a pointer", () => {
  let root: string;
  let pages: string;

  before(async () => {
    root = await mkdtemp(join(tmpdir(), "mastra-runtime-file-ref-unit-"));
    pages = join(root, "agents", "reader", "pages");
    await mkdir(pages, { recursive: true });
  });

  after(async () => {
    await rm(root, { recursive: true, force: true });
  });

  beforeEach(() => {
    resetFileReads();
  });

  /** Writes a page and notes it the way the workspace filesystem does after a base64 read. */
  async function readPage(id: string, bytes: Buffer): Promise<string> {
    const path = join(pages, `${id}.png`);
    await writeFile(path, bytes);
    await noteFileRead(path, bytes.toString("base64"));
    return path;
  }

  it("takes both copies of the bytes out and says where the file is", async () => {
    const bytes = randomBytes(200 * KB);
    const path = await readPage("p1", bytes);
    const before = message("m1", [{ type: "text", text: "Reading." }, readPicture("p1", bytes)]);
    const snapshot = JSON.stringify(before);

    const [saved] = (await messagesWithFileRefs([before], root)) as Message[];

    assert.equal(JSON.stringify(before), snapshot, "the message the turn holds keeps its bytes");
    assert.notEqual(saved, before);
    assert.equal(saved!.content.parts[0], before.content.parts[0], "untouched parts are shared, not copied");

    const part = saved!.content.parts[1]!;
    const stored = JSON.stringify(saved);
    assert.ok(stored.length < 2 * KB, `saved message is ${stored.length} characters`);
    assert.ok(!stored.includes(bytes.toString("base64").slice(0, 256)));

    const info = await stat(path);
    assert.deepEqual(refsOf(part), [
      {
        entry: 1,
        path: "agents/reader/pages/p1.png",
        size: bytes.length,
        mtimeMs: info.mtimeMs,
        sha256: createHash("sha256").update(bytes).digest("hex"),
        mediaType: "image/png",
      },
    ]);
    const call = part.toolInvocation as { result: Record<string, unknown>; toolCallId: string };
    assert.equal(call.toolCallId, "call_p1");
    assert.equal(call.result.data, "[file contents not shown: 200 KB]");
    assert.equal(call.result.text, `pages/p1.png (${bytes.length} bytes, image/png)`);
    const metadata = part.providerMetadata as { openai: unknown; mastra: Record<string, unknown> };
    assert.deepEqual(metadata.openai, { itemId: "fc_1" }, "other providers' metadata is kept");
    assert.equal(metadata.mastra.createdAt, 1);
    assert.deepEqual(metadata.mastra.modelOutput, {
      type: "content",
      value: [
        { type: "text", text: `pages/p1.png (${bytes.length} bytes, image/png)` },
        { type: "text", text: FILE_REF_NOTE },
      ],
    });
  });

  it("gives back the same array when there is nothing to point at", async () => {
    const bytes = randomBytes(200 * KB);
    const messages = [
      message("m1", [{ type: "text", text: "hello" }]),
      // Bytes that came from nowhere on this disk: an MCP server's picture, a read before a restart.
      message("m2", [readPicture("unknown", bytes)]),
    ];

    assert.equal(await messagesWithFileRefs(messages, root), messages);
  });

  it("leaves a picture a person attached alone, whatever it holds", async () => {
    const bytes = randomBytes(200 * KB);
    await readPage("same", bytes);
    const attached = message(
      "m1",
      [{ type: "file", mimeType: "image/png", data: `data:image/png;base64,${bytes.toString("base64")}` }],
      "user",
    );

    assert.deepEqual(await messagesWithFileRefs([attached], root), [attached]);
  });

  it("keeps the bytes of a file that changed before the message was saved", async () => {
    const bytes = randomBytes(200 * KB);
    const path = await readPage("moving", bytes);
    await writeFile(path, randomBytes(200 * KB));
    const messages = [message("m1", [readPicture("moving", bytes)])];

    assert.equal(await messagesWithFileRefs(messages, root), messages);
  });

  it("keeps the bytes of a file that was touched, even when it reads the same", async () => {
    const bytes = randomBytes(200 * KB);
    const path = await readPage("touched", bytes);
    await utimes(path, new Date(), new Date(Date.now() + 60_000));
    const messages = [message("m1", [readPicture("touched", bytes)])];

    assert.equal(await messagesWithFileRefs(messages, root), messages);
  });

  it("keeps the bytes of a file that is not under the data root", async () => {
    const outside = await mkdtemp(join(tmpdir(), "mastra-runtime-file-ref-outside-"));
    try {
      const bytes = randomBytes(200 * KB);
      const path = join(outside, "p.png");
      await writeFile(path, bytes);
      await noteFileRead(path, bytes.toString("base64"));
      const messages = [message("m1", [readPicture("p", bytes)])];

      assert.equal(await messagesWithFileRefs(messages, root), messages);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it("does not note a small file, so it stays in the message", async () => {
    const bytes = randomBytes(Math.floor((INLINE_BINARY_MIN_CHARS * 3) / 4) - 300);
    await readPage("icon", bytes);
    const messages = [message("m1", [readPicture("icon", bytes)])];

    assert.equal(await messagesWithFileRefs(messages, root), messages);
  });

  it("does not note a read whose bytes are not what the file holds", async () => {
    const bytes = randomBytes(200 * KB);
    const path = join(pages, "raced.png");
    await writeFile(path, randomBytes(150 * KB));
    await noteFileRead(path, bytes.toString("base64"));
    const messages = [message("m1", [readPicture("raced", bytes)])];

    assert.equal(await messagesWithFileRefs(messages, root), messages);
  });

  it("points a link's bytes at the file the link leads to", async () => {
    const bytes = randomBytes(200 * KB);
    await mkdir(join(root, "projects", "p-1"), { recursive: true });
    const real = join(root, "projects", "p-1", "chart.png");
    await writeFile(real, bytes);
    const link = join(root, "agents", "reader", "project-chart.png");
    await symlink(real, link).catch(() => undefined);
    await noteFileRead(link, bytes.toString("base64"));

    const [saved] = (await messagesWithFileRefs([message("m1", [readPicture("chart", bytes)])], root)) as Message[];

    assert.equal(refsOf(saved!.content.parts[0]!)[0]!.path, "projects/p-1/chart.png");
  });

  it("works out one picture's pointer once across the saves of a turn", async () => {
    const bytes = randomBytes(200 * KB);
    const path = await readPage("again", bytes);
    const held = message("m1", [readPicture("again", bytes)]);

    const [first] = (await messagesWithFileRefs([held], root)) as Message[];
    // The file changes after the first save. A later save of the same message
    // in memory still writes the pointer it found: the stored copy must not
    // flip back to megabytes, and loading checks the bytes anyway.
    await writeFile(path, randomBytes(200 * KB));
    const [second] = (await messagesWithFileRefs([held], root)) as Message[];

    assert.deepEqual(refsOf(second!.content.parts[0]!), refsOf(first!.content.parts[0]!));
  });

  it("handles a call that has no copy for the model", async () => {
    const bytes = randomBytes(200 * KB);
    await readPage("bare", bytes);
    const part = readPicture("bare", bytes);
    delete part.providerMetadata;

    const [saved] = (await messagesWithFileRefs([message("m1", [part])], root)) as Message[];

    const stored = saved!.content.parts[0]!;
    assert.equal(refsOf(stored)[0]!.entry, -1);
    assert.equal((stored.toolInvocation as { result: { data: string } }).result.data, "[file contents not shown: 200 KB]");
  });

  describe("loading it back", () => {
    async function pointerTo(id: string, bytes: Buffer): Promise<{ ref: StoredFileRef; path: string }> {
      const path = await readPage(id, bytes);
      const [saved] = (await messagesWithFileRefs([message("m1", [readPicture(id, bytes)])], root)) as Message[];
      return { ref: refsOf(saved!.content.parts[0]!)[0]!, path };
    }

    it("returns exactly the bytes that were read", async () => {
      const bytes = randomBytes(200 * KB);
      const { ref } = await pointerTo("back", bytes);

      assert.equal(await loadFileRef(root, ref), bytes.toString("base64"));
    });

    it("returns the same bytes after the file was only touched", async () => {
      const bytes = randomBytes(200 * KB);
      const { ref, path } = await pointerTo("touched-later", bytes);
      await utimes(path, new Date(), new Date(Date.now() + 60_000));

      assert.equal(await loadFileRef(root, ref), bytes.toString("base64"));
    });

    it("returns nothing for a file that now holds something else, even of the same size", async () => {
      const { ref, path } = await pointerTo("changed", randomBytes(200 * KB));
      await writeFile(path, randomBytes(200 * KB));

      assert.equal(await loadFileRef(root, ref), null);
    });

    it("returns nothing for a file that was removed", async () => {
      const { ref, path } = await pointerTo("gone", randomBytes(200 * KB));
      await rm(path);

      assert.equal(await loadFileRef(root, ref), null);
    });

    it("never reads outside the data root, by path or through a link", async () => {
      const outside = await mkdtemp(join(tmpdir(), "mastra-runtime-file-ref-secret-"));
      try {
        const secret = randomBytes(200 * KB);
        await writeFile(join(outside, "secret.png"), secret);
        const ref: StoredFileRef = {
          entry: 1,
          path: "",
          size: secret.length,
          mtimeMs: 0,
          sha256: createHash("sha256").update(secret).digest("hex"),
          mediaType: "image/png",
        };
        const rel = join("..", outside.split("/").pop()!, "secret.png");
        assert.equal(await loadFileRef(root, { ...ref, path: rel }), null);
        assert.equal(await loadFileRef(root, { ...ref, path: join(outside, "secret.png") }), null);

        await symlink(join(outside, "secret.png"), join(pages, "link.png"));
        assert.equal(await loadFileRef(root, { ...ref, path: "agents/reader/pages/link.png" }), null);
      } finally {
        await rm(outside, { recursive: true, force: true });
      }
    });
  });

  describe("reading pointers from stored messages", () => {
    it("finds them by tool call and ignores anything malformed", async () => {
      const bytes = randomBytes(200 * KB);
      await readPage("listed", bytes);
      const saved = await messagesWithFileRefs(
        [message("m1", [readPicture("listed", bytes)]), message("m2", [{ type: "text", text: "done" }])],
        root,
      );
      const forged = message("m3", [
        {
          type: "tool-invocation",
          toolInvocation: { state: "result", toolCallId: "call_forged", toolName: "x", result: {} },
          providerMetadata: {
            mastra: {
              [FILE_REFS_KEY]: [
                { entry: 0, path: "agents/reader/pages/listed.png", size: 1, mtimeMs: 1, sha256: "not-a-hash", mediaType: "image/png" },
                "nonsense",
              ],
            },
          },
        },
      ]);

      const byCall = fileRefsByToolCall([...saved, forged, null, "text"]);

      assert.deepEqual([...byCall.keys()], ["call_listed"]);
      assert.equal(byCall.get("call_listed")![0]!.path, "agents/reader/pages/listed.png");
    });

    it("accepts only a whole pointer", () => {
      const good = { entry: 1, path: "agents/a/p.png", size: 10, mtimeMs: 5.5, sha256: "a".repeat(64), mediaType: "image/png" };
      assert.deepEqual(parseStoredFileRef(good), good);
      assert.deepEqual(parseStoredFileRef({ ...good, extra: true }), good);
      for (const bad of [
        null,
        "x",
        { ...good, entry: 1.5 },
        { ...good, entry: -2 },
        { ...good, path: "" },
        { ...good, size: -1 },
        { ...good, size: 1.5 },
        { ...good, mtimeMs: Number.NaN },
        { ...good, sha256: "A".repeat(64) },
        { ...good, mediaType: "" },
      ]) {
        assert.equal(parseStoredFileRef(bad), null);
      }
    });
  });
});
