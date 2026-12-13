import assert from "node:assert/strict";
import { test } from "node:test";

import { createRunStreamReconnect, RUN_CATCH_UP_ATTEMPTS, type RunCatchUp } from "./run-stream-reconnect";

type Reply = Response | Error;

/** A fake API: answers each path from its own queue, recording every call. */
function fakeApi(routes: { runs?: Reply[]; stream?: Reply[] }) {
  const calls: string[] = [];
  const next = (queue: Reply[] | undefined, path: string): Response => {
    const reply = queue?.shift();
    if (!reply) throw new Error(`unexpected request: ${path}`);
    if (reply instanceof Error) throw reply;
    return reply;
  };
  const apiFetch = async (path: string) => {
    calls.push(path.includes("/stream?") ? `stream ${path.split("after=")[1]}` : "runs");
    return next(path.includes("/stream?") ? routes.stream : routes.runs, path);
  };
  return { apiFetch, calls };
}

const active = () => Response.json({ runs: [{ id: "run1", status: "running" }] });
const ended = () => Response.json({ runs: [] });
const body = () => new Response("data: {}\n\n");

function reconnect(apiFetch: (path: string) => Promise<Response>, extra?: {
  signal?: AbortSignal;
  isOnline?: () => boolean;
  waits?: number[];
}) {
  return createRunStreamReconnect({
    apiFetch,
    sessionId: "s1",
    runId: "run1",
    signal: extra?.signal ?? new AbortController().signal,
    isOnline: extra?.isOnline,
    wait: async (ms) => {
      extra?.waits?.push(ms);
    },
  });
}

test("keeps resuming through a long outage instead of giving up after a few tries", async () => {
  const outage = Array.from({ length: 20 }, () => new TypeError("Failed to fetch"));
  const { apiFetch, calls } = fakeApi({ runs: [...outage, active()], stream: [body()] });
  const waits: number[] = [];
  const stream = await reconnect(apiFetch, { waits })(41, "drop");
  assert.ok(stream, "resumed once the network answered");
  assert.equal(calls.at(-1), "stream 41", "resumes at the cursor");
  assert.equal(waits.length, 20);
  assert.ok(Math.max(...waits) <= 30_000 * 1.2, "backoff is capped (with jitter)");
});

test("waits for the network while offline instead of spending attempts", async () => {
  let online = false;
  let offlineWaits = 0;
  const { apiFetch, calls } = fakeApi({ runs: [active()], stream: [body()] });
  const stream = await createRunStreamReconnect({
    apiFetch,
    sessionId: "s1",
    runId: "run1",
    signal: new AbortController().signal,
    isOnline: () => online,
    wait: async (ms) => {
      assert.equal(ms, Infinity, "offline waits for a wake, not a timer");
      offlineWaits += 1;
      if (offlineWaits === 3) online = true;
    },
  })(7, "drop");
  assert.ok(stream);
  assert.equal(offlineWaits, 3);
  assert.deepEqual(calls, ["runs", "stream 7"], "no requests were sent while offline");
});

test("a run that ended during a drop replays the rest of its log once, then finalizes", async () => {
  const { apiFetch, calls } = fakeApi({ runs: [ended(), ended()], stream: [body()] });
  const resume = reconnect(apiFetch);
  assert.ok(await resume(12, "drop"), "the tail past the cursor is replayed");
  assert.equal(await resume(30, "closed"), null, "the replay's clean close finalizes");
  assert.deepEqual(calls, ["runs", "stream 12", "runs"]);
});

test("a clean close of an ended run finalizes without another request for the log", async () => {
  const { apiFetch, calls } = fakeApi({ runs: [ended()] });
  assert.equal(await reconnect(apiFetch)(30, "closed"), null);
  assert.deepEqual(calls, ["runs"]);
});

test("the end-of-run replay happens at most once even if it drops too", async () => {
  const { apiFetch } = fakeApi({ runs: [ended(), ended()], stream: [body()] });
  const resume = reconnect(apiFetch);
  assert.ok(await resume(12, "drop"));
  assert.equal(await resume(15, "drop"), null);
});

test("a gap opens the log directly, even for a run that already ended", async () => {
  const { apiFetch, calls } = fakeApi({ stream: [body()] });
  assert.ok(await reconnect(apiFetch)(9, "gap"));
  assert.deepEqual(calls, ["stream 9"]);
});

test("lost access stops resuming; a 401 is retried (the session refreshes)", async () => {
  const forbidden = fakeApi({ runs: [new Response("no", { status: 403 })] });
  assert.equal(await reconnect(forbidden.apiFetch)(1, "drop"), null);
  const gone = fakeApi({ runs: [new Response("no", { status: 404 })] });
  assert.equal(await reconnect(gone.apiFetch)(1, "drop"), null);
  const expired = fakeApi({ runs: [new Response("no", { status: 401 }), active()], stream: [body()] });
  assert.ok(await reconnect(expired.apiFetch)(1, "drop"));
});

test("leaving the thread stops the loop", async () => {
  const ctrl = new AbortController();
  const { apiFetch } = fakeApi({ runs: [new TypeError("Failed to fetch")] });
  const resume = createRunStreamReconnect({
    apiFetch,
    sessionId: "s1",
    runId: "run1",
    signal: ctrl.signal,
    wait: async () => {
      ctrl.abort();
    },
  });
  assert.equal(await resume(1, "drop"), null);
});

test("a request whose headers never arrive is abandoned and retried", async () => {
  let attempts = 0;
  const apiFetch = (path: string, init?: RequestInit) => {
    attempts += 1;
    if (attempts === 1) {
      // A socket that died in sleep: no answer until the deadline aborts it.
      return new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      });
    }
    return Promise.resolve(path.includes("/stream?") ? body() : active());
  };
  const resume = createRunStreamReconnect({
    apiFetch,
    sessionId: "s1",
    runId: "run1",
    signal: new AbortController().signal,
    headersTimeoutMs: 10,
    wait: async () => {},
  });
  assert.ok(await resume(3, "drop"));
  assert.equal(attempts, 3, "hung runs request, then runs + stream");
});

/** A snapshot whose fold covers the log up to `lastSeq`. */
function snapshotAt(lastSeq: number, status = "running"): RunCatchUp {
  return {
    seed: { rows: [], cursor: { lastAppliedSeq: lastSeq } as RunCatchUp["seed"]["cursor"] },
    lastSeq,
    status,
  };
}

function catchingUp(
  apiFetch: (path: string) => Promise<Response>,
  snapshots: Array<RunCatchUp | null>,
  waits: number[] = [],
) {
  let requested = 0;
  const resume = createRunStreamReconnect({
    apiFetch,
    sessionId: "s1",
    runId: "run1",
    signal: new AbortController().signal,
    catchUp: async () => {
      requested += 1;
      return snapshots.shift() ?? null;
    },
    wait: async (ms) => {
      waits.push(ms);
    },
  });
  return { resume, snapshotsRequested: () => requested };
}

test("after a drop the stream resumes past the snapshot, which comes along to jump to", async () => {
  const { apiFetch, calls } = fakeApi({ runs: [active()], stream: [body()] });
  const { resume } = catchingUp(apiFetch, [snapshotAt(40)]);
  const resumed = await resume(12, "drop");
  assert.ok(resumed?.body);
  assert.equal(resumed?.catchUp?.lastSeq, 40);
  assert.deepEqual(calls, ["runs", "stream 40"], "events 13–40 are never streamed");
});

test("a run that ended while away is caught up from the snapshot alone", async () => {
  const { apiFetch, calls } = fakeApi({ runs: [ended()] });
  const { resume } = catchingUp(apiFetch, [snapshotAt(90, "succeeded")]);
  const resumed = await resume(12, "drop");
  assert.equal(resumed?.catchUp?.status, "succeeded");
  assert.equal(resumed?.body, null, "there is no tail to open: the turn finalizes on the snapshot");
  assert.deepEqual(calls, ["runs"]);
});

test("a failed snapshot is retried while the reply stays put, then succeeds", async () => {
  const { apiFetch, calls } = fakeApi({ runs: [active(), active(), active()], stream: [body()] });
  const waits: number[] = [];
  const { resume, snapshotsRequested } = catchingUp(apiFetch, [null, null, snapshotAt(40)], waits);
  const resumed = await resume(12, "drop");
  assert.equal(resumed?.catchUp?.lastSeq, 40);
  assert.equal(snapshotsRequested(), 3);
  assert.equal(waits.length, 2, "backs off between attempts");
  assert.deepEqual(calls, ["runs", "runs", "runs", "stream 40"], "no stream opened until the catch-up");
});

test("when the snapshot keeps failing the resume falls back to replaying from the cursor", async () => {
  const runs = Array.from({ length: RUN_CATCH_UP_ATTEMPTS }, active);
  const { apiFetch, calls } = fakeApi({ runs, stream: [body()] });
  const { resume, snapshotsRequested } = catchingUp(apiFetch, []);
  const resumed = await resume(12, "drop");
  assert.ok(resumed?.body);
  assert.equal(resumed?.catchUp, undefined);
  assert.equal(resumed?.replays, true, "the caller holds the replay to paint it at once");
  assert.equal(snapshotsRequested(), RUN_CATCH_UP_ATTEMPTS);
  assert.equal(calls.at(-1), "stream 12");
});

test("a snapshot no further than the cursor means nothing was missed", async () => {
  const live = fakeApi({ runs: [active()], stream: [body()] });
  const resumedLive = await catchingUp(live.apiFetch, [snapshotAt(12)]).resume(12, "drop");
  assert.equal(resumedLive?.catchUp, undefined);
  assert.equal(resumedLive?.replays, false, "live events are not held back");
  assert.deepEqual(live.calls, ["runs", "stream 12"]);
  const over = fakeApi({ runs: [ended()] });
  assert.equal(await catchingUp(over.apiFetch, [snapshotAt(12, "succeeded")]).resume(12, "drop"), null);
  assert.deepEqual(over.calls, ["runs"], "an ended run with nothing missed just finalizes");
});

test("only a drop catches up: a clean close or a gap never asks for a snapshot", async () => {
  const { apiFetch } = fakeApi({ runs: [active()], stream: [body(), body()] });
  const { resume, snapshotsRequested } = catchingUp(apiFetch, [snapshotAt(99), snapshotAt(99)]);
  const closed = await resume(30, "closed");
  assert.equal(closed?.catchUp, undefined);
  assert.equal(closed?.replays, false);
  assert.equal((await resume(31, "gap"))?.catchUp, undefined);
  assert.equal(snapshotsRequested(), 0);
});
