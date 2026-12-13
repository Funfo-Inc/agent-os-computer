import assert from "node:assert/strict";
import { test } from "node:test";
import { readDraft, writeDraft, type DiscussionDraft } from "./drafts";

function storage() {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  };
}

const empty: DiscussionDraft = { text: "", attachments: [], failed: null };

test("a whitespace-only body is no draft: it is removed, not restored on the next visit", () => {
  // An emptied contentEditable keeps a trailing <br>, which serializes as "\n".
  for (const text of ["\n", " ", "\n\n ", "\t"]) {
    const store = storage();
    writeDraft(store, "k", { ...empty, text: "hello" });
    writeDraft(store, "k", { ...empty, text });
    assert.equal(store.items.has("k"), false);
    const restored = readDraft(store, "k");
    assert.equal(restored.text, "");
    assert.deepEqual(restored.attachments, []);
    assert.equal(restored.failed ?? null, null);
  }
});

test("real text, attachments, or a failed send keep the draft", () => {
  const store = storage();
  writeDraft(store, "k", { ...empty, text: " hi " });
  assert.equal(readDraft(store, "k").text, " hi ");
  const attachment = { key: "a", filename: "a.png", status: "ready" as const, driveObjectId: "obj" };
  writeDraft(store, "k", { ...empty, attachments: [attachment] });
  assert.deepEqual(readDraft(store, "k").attachments, [attachment]);
  const failed = { body: "x", text: "x", clientId: "c", attachments: [] };
  writeDraft(store, "k", { ...empty, text: "\n", failed });
  assert.deepEqual(readDraft(store, "k").failed, failed);
});
