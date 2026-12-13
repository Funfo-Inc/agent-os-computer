import assert from "node:assert/strict";
import { test } from "node:test";

import type { DraftStore } from "./composer-drafts";
import {
  composerQueueKey,
  queuedMessagePreview,
  readComposerQueueFrom,
  queuedAhead,
  queuedRowAction,
  steeredEntryInTranscript,
  withoutSteer,
  writeComposerQueueTo,
  type QueuedComposerMessage,
} from "./composer-queue";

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

function entry(
  overrides: Partial<QueuedComposerMessage> = {},
): QueuedComposerMessage {
  return {
    id: "q1",
    content: "hello there",
    typed: "hello there",
    commandId: null,
    attachments: [],
    queuedAt: 1_000,
    ...overrides,
  };
}

test("keys are scoped to the agent computer and the thread", () => {
  assert.equal(composerQueueKey("acme", "th_1"), "agent-os:composer-queue:acme:th_1");
  assert.equal(composerQueueKey(null, "th_1"), null);
  assert.equal(composerQueueKey("acme", undefined), null);
});

test("a queue round-trips with its command and files intact", () => {
  const store = fakeStore();
  const queued = entry({
    content: "<command name=\"compact\">…</command>\n\nplease",
    typed: "please",
    commandId: "compact",
    attachments: [
      { driveObjectId: "d1", filename: "report.pdf", mimeType: "application/pdf" },
    ],
  });
  writeComposerQueueTo(store, "k", [queued], 5_000);
  assert.deepEqual(readComposerQueueFrom(store, "k", 6_000), [queued]);
});

test("an empty queue removes the entry", () => {
  const store = fakeStore();
  writeComposerQueueTo(store, "k", [entry()], 5_000);
  writeComposerQueueTo(store, "k", [], 6_000);
  assert.equal(store.getItem("k"), null);
});

test("a month-old queue is dropped on read", () => {
  const store = fakeStore();
  writeComposerQueueTo(store, "k", [entry()], 0);
  assert.deepEqual(readComposerQueueFrom(store, "k", 31 * DAY_MS), []);
  assert.equal(store.getItem("k"), null);
});

test("malformed entries are skipped, not the whole queue", () => {
  const store = fakeStore();
  store.setItem(
    "k",
    JSON.stringify({
      v: 1,
      savedAt: 1,
      entries: [
        entry({ id: "ok" }),
        { id: "no-content" },
        entry({ id: "blank", content: "   ", typed: "", attachments: [] }),
        entry({
          id: "bad-file",
          attachments: [{ driveObjectId: 42 } as never],
        }),
      ],
    }),
  );
  const read = readComposerQueueFrom(store, "k", 2);
  assert.deepEqual(
    read.map((item) => item.id),
    ["ok", "bad-file"],
  );
  // The unparseable file was dropped from the entry; the text survived.
  assert.deepEqual(read[1].attachments, []);
});

test("unknown payloads read as empty", () => {
  const store = fakeStore();
  store.setItem("k", "not json");
  assert.deepEqual(readComposerQueueFrom(store, "k"), []);
  store.setItem("k", JSON.stringify({ v: 2, entries: [], savedAt: 1 }));
  assert.deepEqual(readComposerQueueFrom(store, "k"), []);
});

test("the row preview shows the user's words, one line, with the command", () => {
  assert.equal(
    queuedMessagePreview(entry({ typed: "line one\n\n  line two  " })),
    "line one line two",
  );
  assert.equal(
    queuedMessagePreview(entry({ typed: "and this", commandId: "compact" })),
    "/compact and this",
  );
  assert.equal(queuedMessagePreview(entry({ typed: "", commandId: "compact" })), "/compact");
  assert.equal(
    queuedMessagePreview(
      entry({
        typed: "",
        attachments: [
          { driveObjectId: "d1", filename: "a.png", mimeType: "image/png" },
          { driveObjectId: "d2", filename: "b.png", mimeType: "image/png" },
        ],
      }),
    ),
    "a.png, b.png",
  );
});

// --- steered entries -------------------------------------------------------

test("a steer marker survives a reload, with or without the id it was given", () => {
  const store = fakeStore();
  const sent = entry({ id: "q1", steer: { runId: "run-1", signalId: "sig-1" } });
  const inFlight = entry({ id: "q2", steer: { runId: "run-1", signalId: null } });
  writeComposerQueueTo(store, "k", [sent, inFlight], 5_000);
  assert.deepEqual(readComposerQueueFrom(store, "k", 6_000), [sent, inFlight]);
});

test("a malformed steer marker is dropped and the message stays queued", () => {
  const store = fakeStore();
  store.setItem(
    "k",
    JSON.stringify({ v: 1, savedAt: 5_000, entries: [{ ...entry(), steer: { signalId: "sig-1" } }] }),
  );
  assert.deepEqual(readComposerQueueFrom(store, "k", 6_000), [entry()]);
});

test("taking the marker off leaves an ordinary queued message", () => {
  assert.deepEqual(withoutSteer(entry({ steer: { runId: "run-1", signalId: "sig-1" } })), entry());
});

test("a steered entry is in the transcript once a row carries its id", () => {
  const steered = entry({ steer: { runId: "run-1", signalId: "sig-1" } });
  assert.equal(steeredEntryInTranscript(steered, []), false);
  assert.equal(steeredEntryInTranscript(steered, [{ steerId: "sig-2", body: "hello there" }]), false);
  assert.equal(steeredEntryInTranscript(steered, [{ steerId: "sig-1", body: "anything" }]), true);
  // Same words from a message that was never steered is someone's ordinary turn.
  assert.equal(steeredEntryInTranscript(steered, [{ body: "hello there" }]), false);
  // An entry that was never steered is never "in the transcript" by this test.
  assert.equal(steeredEntryInTranscript(entry(), [{ steerId: "sig-1", body: "hello there" }]), false);
});

test("an entry whose id never arrived is matched by its words and when they were written", () => {
  const unknown = entry({ queuedAt: 10 * 60_000, steer: { runId: "run-1", signalId: null } });
  const at = (ms: number) => new Date(ms).toISOString();
  assert.equal(
    steeredEntryInTranscript(unknown, [{ steerId: "sig-9", body: " hello there\n", createdAt: at(10 * 60_000 + 500) }]),
    true,
  );
  // The same words steered an hour earlier are an older message.
  assert.equal(
    steeredEntryInTranscript(unknown, [{ steerId: "sig-9", body: "hello there", createdAt: at(0) }]),
    false,
  );
  assert.equal(
    steeredEntryInTranscript(unknown, [{ steerId: "sig-9", body: "something else", createdAt: at(10 * 60_000) }]),
    false,
  );
});

test("a queued message steers a reply that takes it, restarts one that cannot, and waits behind someone else's", () => {
  const running = { isRunning: true, canStop: true, canSteer: true };
  assert.equal(queuedAhead(running), "steer");
  // An agent computer from before steering, or a reply that turned a steer down.
  assert.equal(queuedAhead({ ...running, canSteer: false }), "restart");
  // Someone else's reply: not this person's to stop, so not theirs to steer either.
  assert.equal(queuedAhead({ ...running, canStop: false }), "none");
  assert.equal(queuedAhead({ ...running, canStop: false, canSteer: false }), "none");
  // No reply running (the queue is held): there is nothing to steer, only to send.
  assert.equal(queuedAhead({ isRunning: false, canStop: true, canSteer: true }), "send");
});

test("a message with files restarts the reply where words alone would join it", () => {
  const file = { driveObjectId: "d1", filename: "sales.csv", mimeType: "text/csv", downloadUrl: "/d1" };
  assert.equal(queuedRowAction("steer", { attachments: [] }), "steer");
  assert.equal(queuedRowAction("steer", { attachments: [file] }), "restart");
  for (const ahead of ["restart", "send", "none"] as const) {
    assert.equal(queuedRowAction(ahead, { attachments: [file] }), ahead);
    assert.equal(queuedRowAction(ahead, { attachments: [] }), ahead);
  }
});
