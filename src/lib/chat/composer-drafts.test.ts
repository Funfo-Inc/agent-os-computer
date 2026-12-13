import assert from "node:assert/strict";
import { test } from "node:test";

import { attachmentToken } from "./composer-document";
import {
  composerDraftKey,
  composerScratchDraft,
  pruneComposerDrafts,
  readComposerDraftFrom,
  writeComposerDraftTo,
  type ComposerDraft,
  type DraftStore,
} from "./composer-drafts";

/** A `localStorage` stand-in: same contract, insertion-ordered, no browser. */
function fakeStore(): DraftStore & { entries: Map<string, string> } {
  const entries = new Map<string, string>();
  return {
    entries,
    get length() {
      return entries.size;
    },
    key: (index: number) => [...entries.keys()][index] ?? null,
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => {
      entries.set(key, value);
    },
    removeItem: (key: string) => {
      entries.delete(key);
    },
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** A draft of words only. */
function d(text: string): ComposerDraft {
  return { text, files: [], dropped: [] };
}

/** The saved draft's text, "" when there is none. */
function readText(store: DraftStore, key: string, now: number): string {
  return readComposerDraftFrom(store, key, now)?.text ?? "";
}

test("keys are scoped to the agent computer and the surface", () => {
  assert.equal(
    composerDraftKey("acme", "thread", "th_1"),
    "agent-os:composer-draft:acme:thread:th_1",
  );
  assert.equal(
    composerDraftKey("acme", "agent", "scout"),
    "agent-os:composer-draft:acme:agent:scout",
  );
  // Same id, different workspace / surface → different draft.
  assert.notEqual(
    composerDraftKey("acme", "thread", "x"),
    composerDraftKey("other", "thread", "x"),
  );
  assert.notEqual(
    composerDraftKey("acme", "thread", "x"),
    composerDraftKey("acme", "agent", "x"),
  );
});

test("persistence is off until both the agent computer and the id are known", () => {
  assert.equal(composerDraftKey("", "thread", "th_1"), null);
  assert.equal(composerDraftKey(null, "thread", "th_1"), null);
  assert.equal(composerDraftKey("acme", "agent", ""), null);
  assert.equal(composerDraftKey("acme", "agent", undefined), null);
});

test("a draft round-trips", () => {
  const store = fakeStore();
  const key = composerDraftKey("acme", "thread", "th_1")!;
  writeComposerDraftTo(store, key, d("half a sentence"), 1_000);
  assert.equal(readText(store, key, 2_000), "half a sentence");
});

test("an empty draft removes the entry — a sent message never comes back", () => {
  const store = fakeStore();
  const key = composerDraftKey("acme", "thread", "th_1")!;
  writeComposerDraftTo(store, key, d("typed, then sent"), 1_000);
  writeComposerDraftTo(store, key, d(""), 2_000);
  assert.equal(store.entries.size, 0);
  assert.equal(readText(store, key, 2_000), "");
  // Whitespace-only counts as empty too.
  writeComposerDraftTo(store, key, d("text"), 3_000);
  writeComposerDraftTo(store, key, d("  \n "), 4_000);
  assert.equal(readText(store, key, 4_000), "");
});

test("drafts nobody came back to expire on read", () => {
  const store = fakeStore();
  const key = composerDraftKey("acme", "thread", "th_1")!;
  writeComposerDraftTo(store, key, d("stale"), 0);
  assert.equal(readText(store, key, 29 * DAY_MS), "stale");
  assert.equal(readText(store, key, 31 * DAY_MS), "");
  // …and the expired entry is gone, not just hidden.
  assert.equal(store.entries.size, 0);
});

test("a corrupt or foreign entry reads as no draft", () => {
  const store = fakeStore();
  const key = composerDraftKey("acme", "thread", "th_1")!;
  store.setItem(key, "not json");
  assert.equal(readText(store, key, 1_000), "");
  store.setItem(key, JSON.stringify({ v: 99, text: "future", savedAt: 1_000 }));
  assert.equal(readText(store, key, 1_000), "");
});

test("pruning drops expired drafts and leaves everything else alone", () => {
  const store = fakeStore();
  const fresh = composerDraftKey("acme", "thread", "fresh")!;
  const stale = composerDraftKey("acme", "thread", "stale")!;
  writeComposerDraftTo(store, fresh, d("keep me"), 40 * DAY_MS);
  writeComposerDraftTo(store, stale, d("drop me"), 0);
  store.setItem("unrelated:key", "someone else's value");

  pruneComposerDrafts(store, 40 * DAY_MS);

  assert.equal(readText(store, fresh, 40 * DAY_MS), "keep me");
  assert.equal(store.entries.has(stale), false);
  assert.equal(store.entries.get("unrelated:key"), "someone else's value");
});

test("the store is capped, oldest drafts first", () => {
  const store = fakeStore();
  for (let i = 0; i < 70; i += 1) {
    writeComposerDraftTo(
      store,
      composerDraftKey("acme", "thread", `th_${i}`)!,
      d(`draft ${i}`),
      1_000 + i,
    );
  }
  assert.equal(store.entries.size, 60);
  // The 10 oldest went; the newest survived.
  assert.equal(readText(store, composerDraftKey("acme", "thread", "th_0")!, 2_000), "");
  assert.equal(readText(store, composerDraftKey("acme", "thread", "th_9")!, 2_000), "");
  assert.equal(
    readText(store, composerDraftKey("acme", "thread", "th_10")!, 2_000),
    "draft 10",
  );
  assert.equal(
    readText(store, composerDraftKey("acme", "thread", "th_69")!, 2_000),
    "draft 69",
  );
});

test("re-typing into an existing draft doesn't count against the cap", () => {
  const store = fakeStore();
  const key = composerDraftKey("acme", "thread", "th_1")!;
  for (let i = 0; i < 100; i += 1) {
    writeComposerDraftTo(store, key, d(`revision ${i}`), 1_000 + i);
  }
  assert.equal(store.entries.size, 1);
  assert.equal(readText(store, key, 2_000), "revision 99");
});

test("a write that hits the quota makes room and retries", () => {
  const store = fakeStore();
  const stale = composerDraftKey("acme", "thread", "stale")!;
  writeComposerDraftTo(store, stale, d("ancient"), 0);

  let fail = true;
  const realSetItem = store.setItem.bind(store);
  store.setItem = (key: string, value: string) => {
    if (fail) {
      fail = false;
      throw new DOMException("quota", "QuotaExceededError");
    }
    realSetItem(key, value);
  };

  const key = composerDraftKey("acme", "thread", "th_1")!;
  writeComposerDraftTo(store, key, d("still typing"), 40 * DAY_MS);

  assert.equal(readText(store, key, 40 * DAY_MS), "still typing");
  assert.equal(store.entries.has(stale), false);
});

// --- Files in a draft (2026-11-16) ------------------------------------------
// A draft used to keep each file as the bare text `📎 name`. Coming back to it
// showed what looked like the files but sent none: a member's two meeting
// recordings never reached the agent. Uploaded files now come back as files,
// and the rest are asked for again.

const YOU = {
  id: "c-you",
  filename: "meeting-20261116-0912-you.webm",
  status: "ready" as const,
  attachment: {
    driveObjectId: "5223968f-065c-46e8-bb37-b521f8165f26",
    filename: "meeting-20261116-0912-you.webm",
    mimeType: "audio/webm",
    sizeBytes: 15_606_101,
    downloadUrl: "https://example.test/signed?sig=secret",
  },
};

test("an uploaded file is kept as a file, never as its name", () => {
  const text = `Please make minutes from this meeting. ${attachmentToken(YOU)} `;
  const draft = composerScratchDraft(text, [YOU]);
  assert.equal(draft.text, text);
  assert.deepEqual(draft.dropped, []);
  assert.deepEqual(draft.files, [
    {
      composerId: "c-you",
      driveObjectId: YOU.attachment.driveObjectId,
      filename: YOU.attachment.filename,
      mimeType: "audio/webm",
      sizeBytes: 15_606_101,
    },
  ]);
  assert.equal(draft.text.includes("📎"), false);
});

test("a stored file round-trips, without its signed link", () => {
  const store = fakeStore();
  const key = composerDraftKey("acme", "agent", "meeting-minutes")!;
  const draft = composerScratchDraft(`Minutes please ${attachmentToken(YOU)}`, [YOU]);
  writeComposerDraftTo(store, key, draft, 1_000);
  assert.equal(store.entries.get(key)?.includes("sig=secret"), false);
  assert.deepEqual(readComposerDraftFrom(store, key, 2_000), draft);
});

test("a file still uploading or failed is taken out of the text and named", () => {
  const uploading = { id: "c-up", filename: "big.mp4", status: "uploading" as const };
  const failed = { id: "c-bad", filename: "notes.pdf", status: "failed" as const };
  const text = `See ${attachmentToken(uploading)} and ${attachmentToken(failed)} and ${attachmentToken(YOU)}`;
  const draft = composerScratchDraft(text, [uploading, failed, YOU]);
  assert.equal(draft.text, `See  and  and ${attachmentToken(YOU)}`);
  assert.deepEqual(draft.dropped, ["big.mp4", "notes.pdf"]);
  assert.deepEqual(draft.files.map((file) => file.composerId), ["c-you"]);
});

test("a token with no file behind it is named, not kept", () => {
  const draft = composerScratchDraft(
    `Hi ${attachmentToken({ id: "gone", filename: "old.csv" })}`,
    [],
  );
  assert.deepEqual(draft, { text: "Hi ", files: [], dropped: ["old.csv"] });
});

test("a pasted text keeps its words, as before", () => {
  const paste = {
    id: "paste",
    filename: "Pasted text.txt",
    status: "ready" as const,
    pastedText: "日本語\n".repeat(2_000),
    attachment: { driveObjectId: "d-paste", filename: "Pasted text.txt", mimeType: "text/plain" },
  };
  const draft = composerScratchDraft(`Before ${attachmentToken(paste)} after`, [paste]);
  assert.deepEqual(draft, { text: `Before ${paste.pastedText} after`, files: [], dropped: [] });
});

test("a draft whose only content is a file to attach again is kept", () => {
  const store = fakeStore();
  const key = composerDraftKey("acme", "thread", "th_1")!;
  writeComposerDraftTo(store, key, { text: " ", files: [], dropped: ["big.mp4"] }, 1_000);
  assert.deepEqual(readComposerDraftFrom(store, key, 2_000), {
    text: " ",
    files: [],
    dropped: ["big.mp4"],
  });
});

test("a stored token whose file is missing comes back as a name to attach again", () => {
  const store = fakeStore();
  const key = composerDraftKey("acme", "thread", "th_1")!;
  const token = attachmentToken({ id: "c-x", filename: "x.pdf" });
  store.setItem(
    key,
    JSON.stringify({ v: 2, text: `Look ${token}`, files: [{ composerId: "c-x" }], dropped: [], savedAt: 1_000 }),
  );
  assert.deepEqual(readComposerDraftFrom(store, key, 2_000), {
    text: "Look ",
    files: [],
    dropped: ["x.pdf"],
  });
});

test("an old v1 draft's file names are asked for again, not restored as text", () => {
  const store = fakeStore();
  const key = composerDraftKey("acme", "agent", "meeting-minutes")!;
  store.setItem(
    key,
    JSON.stringify({
      v: 1,
      text: "この会議の議事録を作成してください。 📎 meeting-20261116-0912-you.webm 📎 Q3 plan.final.pdf\n📎 no extension",
      savedAt: 1_000,
    }),
  );
  assert.deepEqual(readComposerDraftFrom(store, key, 2_000), {
    text: "この会議の議事録を作成してください。  \n📎 no extension",
    files: [],
    dropped: ["meeting-20261116-0912-you.webm", "Q3 plan.final.pdf"],
  });
  // Words alone in a v1 draft come back as they were.
  store.setItem(key, JSON.stringify({ v: 1, text: "just words", savedAt: 1_000 }));
  assert.deepEqual(readComposerDraftFrom(store, key, 2_000), d("just words"));
});
