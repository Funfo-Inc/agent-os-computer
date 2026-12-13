import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createThreadSync,
  nextThreadPollMs,
  shouldSyncSharedThread,
  shouldSyncThreadOnWake,
  THREAD_ACTIVE_POLL_MS,
  THREAD_LIVE_SAFETY_POLL_MS,
} from "./thread-sync";

test("both the shared-thread owner and recipient watch remote sends", () => {
  assert.equal(shouldSyncSharedThread({ persisted: true, isOwner: true, isShared: true }), true);
  assert.equal(shouldSyncSharedThread({ persisted: true, isOwner: false }), true);
  assert.equal(shouldSyncSharedThread({ persisted: true, isOwner: true }), false);
  assert.equal(shouldSyncSharedThread({ persisted: false, isOwner: false }), false);
  assert.equal(shouldSyncSharedThread({ persisted: true, isOwner: false, channelPlatform: "lark" }), false);
});

test("every saved thread re-checks on a wake, including one only its owner sees", () => {
  // The owner may have sent from another device, or the reply may have
  // finished while the Mac slept.
  assert.equal(shouldSyncThreadOnWake({ persisted: true }), true);
  assert.equal(shouldSyncThreadOnWake({ persisted: false }), false);
  assert.equal(shouldSyncThreadOnWake({ persisted: true, channelPlatform: "lark" }), false);
});

test("a remote reply finishing between polls refreshes the transcript", async () => {
  let revision = "first:succeeded";
  let refreshes = 0;
  let attaches = 0;
  const sync = createThreadSync({
    fetchActivity: async () => ({ runs: [], revision }),
    isStreaming: () => false,
    rehydrate: () => { refreshes++; },
    attach: async () => { attaches++; },
  });
  await sync.poll();
  await sync.poll();
  assert.equal(refreshes, 1);
  revision = "second:succeeded";
  await sync.poll();
  assert.equal(refreshes, 2);
  assert.equal(attaches, 0);
});

test("local completion broadcasts do not reload or replay a reply this tab received", async () => {
  let revision = "local:running:before";
  let liveRunId: string | null = "local";
  const completed = new Set<string>();
  let runs = [{ id: "local", status: "running" }];
  let refreshes = 0;
  let attaches = 0;
  const sync = createThreadSync({
    fetchActivity: async () => ({ runs, revision }),
    isStreaming: () => liveRunId !== null,
    hasLocalRun: (id) => id === liveRunId || completed.has(id),
    rehydrate: () => { refreshes++; },
    attach: async () => { attaches++; },
  });
  await sync.poll();
  // The terminal broadcast beats the last frames of the same reply.
  runs = [];
  revision = "local:succeeded:after";
  await sync.poll();
  completed.add("local");
  liveRunId = null;
  // Another status update after the stream closes still concerns that reply.
  revision = "local:succeeded:later";
  await sync.poll();
  assert.equal(refreshes, 0);
  // A stale active index must not reattach and swap in a second catch-up.
  runs = [{ id: "local", status: "running" }];
  await sync.poll();
  assert.equal(attaches, 0);
  // A different member/device's short turn finished between checks.
  runs = [];
  revision = "remote:succeeded:next";
  await sync.poll();
  assert.equal(refreshes, 1);
});

test("remote follow-ups still hydrate while this tab streams its own run", async () => {
  let revision = "local:running:before";
  let refreshes = 0;
  const sync = createThreadSync({
    fetchActivity: async () => ({ runs: [{ id: "remote", status: "queued" }], revision }),
    isStreaming: () => true,
    hasLocalRun: (id) => id === "local",
    rehydrate: () => { refreshes++; },
    attach: async () => { assert.fail("must keep the local stream"); },
  });
  await sync.poll();
  revision = "remote:queued:after";
  await sync.poll();
  assert.equal(refreshes, 1);
});

test("an interrupted local stream recovers a completion revision it previously skipped", async () => {
  let streaming = true;
  let refreshes = 0;
  const sync = createThreadSync({
    fetchActivity: async () => ({ runs: [], revision: "local:succeeded:after" }),
    isStreaming: () => streaming,
    hasLocalRun: (id) => id === "local" && streaming,
    rehydrate: () => { refreshes++; },
    attach: async () => { assert.fail("the run already ended"); },
  });
  await sync.poll();
  assert.equal(refreshes, 0);
  // The viewer stopped/failed before draining, so it never marks completion.
  streaming = false;
  await sync.poll();
  await sync.poll();
  assert.equal(refreshes, 1, "the same terminal revision must still heal an incomplete local reply");
});

test("a new user message hydrates while the current response keeps streaming", async () => {
  let revision = "first:running";
  let refreshes = 0;
  let attaches = 0;
  let finish!: () => void;
  const streaming = new Promise<void>((resolve) => { finish = resolve; });
  const sync = createThreadSync({
    fetchActivity: async () => ({ runs: [{ id: "first", status: "running" }], revision }),
    isStreaming: () => false,
    rehydrate: () => { refreshes++; },
    attach: async () => { attaches++; await streaming; },
  });
  await sync.poll();
  revision = "second:queued";
  await sync.poll();
  assert.equal(refreshes, 2);
  assert.equal(attaches, 1, "never attaches twice while the stream is open");
  finish();
  sync.stop();
});

test("a local send winning the poll race keeps its stream", async () => {
  let streaming = false;
  let attaches = 0;
  const sync = createThreadSync({
    fetchActivity: async () => {
      streaming = true;
      return { runs: [{ id: "local", status: "running" }], revision: "local:running" };
    },
    isStreaming: () => streaming,
    rehydrate: () => {},
    attach: async () => { attaches++; },
  });
  await sync.poll();
  assert.equal(attaches, 0, "must not replace the local send's stream");
});

test("leaving a thread ignores an outstanding activity response", async () => {
  let attaches = 0;
  let respond!: (value: { runs: { id: string; status: string }[]; revision: string }) => void;
  const response = new Promise<{ runs: { id: string; status: string }[]; revision: string }>((resolve) => { respond = resolve; });
  const sync = createThreadSync({
    fetchActivity: () => response,
    isStreaming: () => false,
    rehydrate: () => { assert.fail("unmounted"); },
    attach: async () => { attaches++; },
  });
  const poll = sync.poll();
  sync.stop();
  respond({ runs: [{ id: "remote", status: "running" }], revision: "remote:running" });
  await poll;
  assert.equal(attaches, 0);
});

test("failed activity requests and stream attaches can be retried", async () => {
  let requests = 0;
  let attaches = 0;
  const sync = createThreadSync({
    fetchActivity: async () => {
      if (++requests === 1) throw new Error("offline");
      return { runs: [{ id: "remote", status: "running" }], revision: "remote:running" };
    },
    isStreaming: () => false,
    rehydrate: () => {},
    attach: async () => { attaches++; throw new Error("stream unavailable"); },
  });
  await assert.rejects(sync.poll(), /offline/);
  await sync.poll();
  await sync.poll();
  assert.equal(attaches, 2);
});

test("a poll asked for mid-request runs once more afterwards, never in parallel", async () => {
  let inFlight = 0;
  let maxInFlight = 0;
  let requests = 0;
  let release!: () => void;
  const firstRequest = new Promise<void>((resolve) => { release = resolve; });
  const sync = createThreadSync({
    fetchActivity: async () => {
      requests++;
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      if (requests === 1) await firstRequest;
      inFlight--;
      return { runs: [], revision: `r${requests}` };
    },
    isStreaming: () => false,
    rehydrate: () => {},
    attach: async () => {},
  });
  const first = sync.poll();
  // Two broadcasts land while the first request is still out.
  void sync.poll();
  void sync.poll();
  release();
  await first;
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(requests, 2, "the requests asked for meanwhile collapse into one follow-up");
  assert.equal(maxInFlight, 1);
});

test("with live updates a thread only polls as a safety net — or while a run waits to be attached", () => {
  for (const shared of [true, false]) {
    assert.equal(nextThreadPollMs({ shared, live: true, awaitingAttach: false }), THREAD_LIVE_SAFETY_POLL_MS);
    assert.equal(nextThreadPollMs({ shared, live: true, awaitingAttach: true }), THREAD_ACTIVE_POLL_MS);
    assert.equal(nextThreadPollMs({ shared, live: false, awaitingAttach: true }), THREAD_ACTIVE_POLL_MS);
  }
});

test("without live updates shared threads poll as before and private ones wait for a wake", () => {
  assert.equal(nextThreadPollMs({ shared: true, live: false, awaitingAttach: false }), THREAD_ACTIVE_POLL_MS);
  assert.equal(nextThreadPollMs({ shared: false, live: false, awaitingAttach: false }), null);
});

test("the first check right after the transcript loaded notes the revision without reloading it", async () => {
  let revision = "r1";
  let refreshes = 0;
  const sync = createThreadSync({
    fetchActivity: async () => ({ runs: [], revision }),
    isStreaming: () => false,
    rehydrate: () => { refreshes++; },
    attach: async () => {},
    freshForMs: 10_000,
  });
  await sync.poll();
  assert.equal(refreshes, 0);
  revision = "r2";
  await sync.poll();
  assert.equal(refreshes, 1, "a later change still reloads it");
});

test("a first check long after the thread opened (a wake) still reloads the transcript", async () => {
  let refreshes = 0;
  const sync = createThreadSync({
    fetchActivity: async () => ({ runs: [], revision: "r1" }),
    isStreaming: () => false,
    rehydrate: () => { refreshes++; },
    attach: async () => {},
    freshForMs: 0,
  });
  await sync.poll();
  assert.equal(refreshes, 1);
});
