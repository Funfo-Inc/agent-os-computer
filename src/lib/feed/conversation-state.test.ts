import assert from "node:assert/strict";
import { test } from "node:test";
import {
  feedDraftKey,
  isNearLatest,
  isPersistedMessage,
  literalSearchPattern,
} from "./conversation-state";
import {
  readDraft,
  retainFailedDraft,
  writeDraft,
  type FailedDraft,
} from "../discussion/drafts";
import { parseCommentCursor } from "../discussion/comment-pagination";

const id = "9d404d58-d870-49e2-b550-cac2898356bc";
const storage = () => {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
    removeItem: (key: string) => {
      values.delete(key);
    },
  };
};

test("group and reply drafts are isolated by agent computer, reader, and thread", () => {
  const keys = [
    feedDraftKey("a", "u1", "g"),
    feedDraftKey("b", "u1", "g"),
    feedDraftKey("a", "u2", "g"),
    feedDraftKey("a", "u1", "other"),
    feedDraftKey("a", "u1", "g", "t1"),
    feedDraftKey("a", "u1", "g", "t2"),
  ];
  assert.equal(new Set(keys).size, keys.length);
  assert.equal(feedDraftKey("a", null, "g"), null);
  const store = storage();
  keys.forEach((key, i) =>
    writeDraft(store, key!, { text: `draft ${i}`, attachments: [] }),
  );
  keys.forEach((key, i) =>
    assert.equal(readDraft(store, key!).text, `draft ${i}`),
  );
});

test("an unconfirmed send survives reload without replacing a newer draft", () => {
  const store = storage();
  const failed: FailedDraft = {
    body: "first <file:id|report.pdf>",
    text: "first",
    clientId: id,
    attachments: [
      { key: "a", filename: "report.pdf", status: "ready", driveObjectId: id },
    ],
  };
  writeDraft(
    store,
    "draft",
    retainFailedDraft({ text: "next message", attachments: [] }, failed),
  );
  const restored = readDraft(store, "draft");
  assert.equal(restored.text, "next message");
  assert.deepEqual(restored.failed, failed);
  writeDraft(store, "draft", { ...restored, failed: null });
  assert.equal(readDraft(store, "draft").text, "next message");
  writeDraft(store, "draft", { text: "", attachments: [] });
  assert.equal(store.getItem("draft"), null);
});

test("corrupt and unavailable draft storage cannot prevent composing", () => {
  const store = storage();
  store.setItem("draft", "not json");
  assert.deepEqual(readDraft(store, "draft"), { text: "", attachments: [] });
  store.setItem(
    "draft",
    JSON.stringify({
      text: "kept",
      attachments: [
        null,
        {},
        { key: "a", filename: "a", status: "ready", driveObjectId: id },
      ],
    }),
  );
  assert.equal(readDraft(store, "draft").attachments.length, 1);
  const blocked = {
    getItem: () => {
      throw Error("blocked");
    },
    setItem: () => {
      throw Error("quota");
    },
    removeItem: () => {
      throw Error("blocked");
    },
  };
  assert.doesNotThrow(() =>
    writeDraft(blocked, "d", { text: "draft", attachments: [] }),
  );
  assert.equal(readDraft(blocked, "d").text, "");
});

test("incoming messages follow the bottom only when the reader is near it", () => {
  assert.equal(isNearLatest(100, 500, 1000), false);
  assert.equal(isNearLatest(450, 500, 1000), true);
  assert.equal(isPersistedMessage("optimistic-" + id), false);
  assert.equal(isPersistedMessage(id), true);
});

test("search treats SQL wildcards literally and pagination rejects filter syntax", () => {
  assert.equal(literalSearchPattern("売上_100%\\"), "%売上\\_100\\%\\\\%");
  assert.equal(literalSearchPattern("销售"), "%销售%");
  assert.equal(parseCommentCursor(`September 24, 2026|${id}`), null);
  assert.equal(parseCommentCursor(`2026-09-24T01:00:00Z),id.gt.0|${id}`), null);
  assert.equal(
    parseCommentCursor(`2026-09-24T01:00:00.123456+00:00|${id}`)?.createdAt,
    "2026-09-24T01:00:00.123456+00:00",
  );
});
