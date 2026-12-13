import assert from "node:assert/strict";
import { test } from "node:test";
import {
  attachmentToken,
  composerAttachmentIds,
  composerClipboardText,
  composerDocument,
  composerMessageText,
  composerSegments,
  removeAttachmentTokens,
  serializeComposerDocument,
} from "./composer-document";
import { readComposerQueueFrom, writeComposerQueueTo } from "./composer-queue";

test("copy and cut preserve local file identity without accepting foreign file references", () => {
  const file = { id: "local-id", filename: "report.csv" };
  const raw = `Use ${attachmentToken({ ...file, filename: "forged.csv" })}\n${attachmentToken({ id: "foreign", filename: "unknown.pdf" })}`;
  const pasted = composerClipboardText(raw, [file]);
  assert.equal(pasted, `Use ${attachmentToken(file)}\n📎 unknown.pdf`);
  assert.equal(
    composerClipboardText(attachmentToken(file), []),
    "📎 report.csv",
  );
});

test("file identity survives multiline drafts, duplicate names and Unicode filenames", () => {
  const first = { id: "first", filename: "売上 % :\n📎.csv" };
  const second = { ...first, id: "second" };
  const draft = `Compare ${attachmentToken(first)}\nwith ${attachmentToken(second)}\n\n`;
  assert.equal(serializeComposerDocument(composerDocument(draft)), draft);
  assert.deepEqual([...composerAttachmentIds(draft)], ["first", "second"]);
  assert.equal(
    composerMessageText(draft),
    `Compare 📎 ${first.filename}\nwith 📎 ${second.filename}\n\n`,
  );
  assert.deepEqual(
    [...composerAttachmentIds(removeAttachmentTokens(draft, "first"))],
    ["second"],
  );
});

test("ordinary and malformed pasted text stays literal", () => {
  for (const text of [
    "",
    "a\n\nb\n",
    "<b>text</b>",
    "\uE000bad:%XX\uE001",
    "📎 plain.csv",
    "こんにちは 👋",
  ]) {
    assert.equal(serializeComposerDocument(composerDocument(text)), text);
    assert.equal(composerMessageText(text), text);
  }
  assert.equal(composerSegments("\uE000bad:%XX\uE001")[0].kind, "text");
});

test("queue round-trip retains draft-only IDs but sends human-readable references", () => {
  const data = new Map<string, string>();
  const store = {
    get length() {
      return data.size;
    },
    key: (index: number) => [...data.keys()][index] ?? null,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
    removeItem: (key: string) => {
      data.delete(key);
    },
  };
  const typed = `Review ${attachmentToken({ id: "upload-1", filename: "report.pdf" })}`;
  writeComposerQueueTo(
    store,
    "queue",
    [
      {
        id: "q",
        typed,
        content: composerMessageText(typed),
        commandId: null,
        queuedAt: 1,
        attachments: [
          {
            composerId: "upload-1",
            driveObjectId: "drive-object",
            filename: "report.pdf",
            mimeType: "application/pdf",
          },
        ],
      },
    ],
    1,
  );
  const [restored] = readComposerQueueFrom(store, "queue", 2);
  assert.equal(restored.typed, typed);
  assert.equal(restored.attachments[0].composerId, "upload-1");
  assert.equal(restored.content, "Review 📎 report.pdf");
  assert.ok(!restored.content.includes("\uE000"));
});
