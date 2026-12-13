import assert from "node:assert/strict";
import { test } from "node:test";
import {
  attachmentToken,
  composerDocument,
  serializeComposerDocument,
} from "@/lib/chat/composer-document";
import { formatMention, parseMentions } from "@/lib/projects/mentions";
import {
  discussionComposerMessage,
  durableComposerAttachments,
  restoreDiscussionAttachments,
} from "./composer-attachments";
import { parseFileTokens } from "./file-tokens";
import type { DraftAttachment } from "./drafts";

const first = "12345678-1234-4234-8234-123456789abc";
const second = "12345678-1234-4234-8234-123456789abd";
const files: DraftAttachment[] = [
  {
    key: "one",
    filename: "売上.csv",
    status: "ready",
    driveObjectId: first,
    mimeType: "text/csv",
  },
  {
    key: "two",
    filename: "売上.csv",
    status: "ready",
    driveObjectId: second,
    mimeType: "text/csv",
  },
];

test("discussion mentions and same-name file identities round-trip together at their original positions", () => {
  const mention = formatMention({
    kind: "agent",
    ref: "analyst",
    label: "分析担当",
  });
  const text = `${mention} Compare ${attachmentToken({ id: "one", filename: "売上.csv" })}\nwith ${attachmentToken({ id: "two", filename: "売上.csv" })} 👋`;
  const doc = composerDocument(text, true);
  assert.equal(doc.content?.[0].content?.[0].type, "discussionMention");
  assert.equal(serializeComposerDocument(doc), text);
  const restored = restoreDiscussionAttachments(text, files);
  assert.equal(restored.text, text);
  const message = discussionComposerMessage(text, restored.items);
  assert.equal(
    message,
    `${mention} Compare <file:${first}|売上.csv>\nwith <file:${second}|売上.csv> 👋`,
  );
  assert.deepEqual(
    parseFileTokens(message).map((file) => file.id),
    [first, second],
  );
  assert.equal(parseMentions(message)[0].ref, "analyst");
});

test("legacy tray drafts migrate documents and images inline", () => {
  const draft = restoreDiscussionAttachments("Please review", [
    files[0],
    { ...files[1], filename: "photo.png", mimeType: undefined },
  ]);
  assert.equal(
    draft.text,
    `Please review ${attachmentToken({ id: "one", filename: "売上.csv" })} ${attachmentToken({ id: "two", filename: "photo.png" })} `,
  );
  assert.equal(draft.items[1].mimeType, "image/png");
  assert.deepEqual(
    parseFileTokens(discussionComposerMessage(draft.text, draft.items)).map(
      (file) => file.id,
    ),
    [first, second],
  );
});

test("draft persistence keeps durable metadata but never local bytes or blob URLs", () => {
  const item = restoreDiscussionAttachments("", files).items[0];
  const persisted = durableComposerAttachments([
    {
      ...item,
      status: "uploading",
      file: new File(["data"], "data.csv"),
      previewUrl: "blob:local",
    },
  ]);
  assert.equal(persisted[0].status, "error");
  assert.equal(JSON.stringify(persisted).includes("blob:"), false);
  assert.equal("file" in persisted[0], false);
  const restored = restoreDiscussionAttachments("", persisted);
  assert.equal(restored.items[0].status, "failed");
  assert.equal(restored.items[0].attachment, undefined);
  assert.equal(restored.items[0].file, undefined);
  assert.ok(restored.text.includes("one"));
});

test("a files-only discussion still sends existing file tokens without a draft marker", () => {
  const draft = restoreDiscussionAttachments("", [
    { ...files[0], filename: "photo.png", mimeType: "image/png" },
  ]);
  assert.equal(
    draft.text,
    `${attachmentToken({ id: "one", filename: "photo.png" })} `,
  );
  assert.equal(
    discussionComposerMessage(draft.text, draft.items),
    `<file:${first}|photo.png>`,
  );
});
