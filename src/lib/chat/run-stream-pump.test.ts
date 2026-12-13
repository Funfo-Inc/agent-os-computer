import assert from "node:assert/strict";
import { test } from "node:test";

import { createRunFold, rehydrateRunFoldSnapshot, snapshotBubbleId } from "./run-fold";
import { pumpRunStream, RUN_REPLAY_SETTLE_MS } from "./run-stream-pump";
import type { RunStreamEndReason } from "./run-stream-reconnect";

function ev(seq: number, text: string): string {
  return `event: run-event\ndata: ${JSON.stringify({ seq })}\n\ndata: ${JSON.stringify({
    type: "text-delta",
    payload: { text },
  })}\n\n`;
}

const encoder = new TextEncoder();

/** A body that sends `chunks`, then closes, fails, or stays open until `signal` aborts. */
function body(
  chunks: string[],
  end: "close" | "error" | "hang" = "close",
  signal?: AbortSignal,
): ReadableStream<Uint8Array> {
  let next = 0;
  // Chunks go out one per pull: erroring a stream discards whatever is still
  // queued, and a network failure only loses what hadn't arrived yet.
  return new ReadableStream<Uint8Array>({
    start(controller) {
      signal?.addEventListener("abort", () => controller.error(new DOMException("aborted", "AbortError")));
    },
    pull(controller) {
      if (next < chunks.length) {
        controller.enqueue(encoder.encode(chunks[next++]));
        return;
      }
      if (end === "close") controller.close();
      else if (end === "error") controller.error(new TypeError("network error"));
      else return new Promise<void>(() => {});
    },
  });
}

function fold() {
  return createRunFold({ agentMsgId: "a1", agentName: "A", now: () => "10:00", runId: "run1", strictSeq: true });
}

function text(f: ReturnType<typeof fold>): string {
  return f.rows().map((row) => row.body).join("");
}

test("a dropped connection resumes at the cursor and the reply ends whole", async () => {
  const f = fold();
  const calls: Array<[number, RunStreamEndReason]> = [];
  const segments = [body([ev(3, " world")])];
  await pumpRunStream({
    // The last event arrived cut in half when the network went.
    body: body([ev(1, "Hello"), ev(2, ","), ev(3, " wor").slice(0, 30)], "error"),
    fold: f,
    reconnect: async (after, reason) => {
      calls.push([after, reason]);
      const next = segments.shift();
      return next ? { body: next } : null;
    },
  });
  assert.deepEqual(calls, [[2, "drop"], [3, "closed"]]);
  assert.equal(text(f), "Hello, world");
});

test("a stalled connection is replaced after the stall window", async () => {
  const f = fold();
  const calls: Array<[number, RunStreamEndReason]> = [];
  const hang = new AbortController();
  await pumpRunStream({
    body: body([ev(1, "Hi")], "hang", hang.signal),
    fold: f,
    stallTimeoutMs: 20,
    reconnect: async (after, reason) => {
      calls.push([after, reason]);
      hang.abort();
      return calls.length === 1 ? { body: body([ev(2, " there")]) } : null;
    },
  });
  assert.deepEqual(calls, [[1, "drop"], [2, "closed"]]);
  assert.equal(text(f), "Hi there");
});

test("a skipped event resumes at the cursor as a gap", async () => {
  const f = fold();
  const calls: Array<[number, RunStreamEndReason]> = [];
  await pumpRunStream({
    body: body([ev(1, "a"), ev(3, "c")]),
    fold: f,
    reconnect: async (after, reason) => {
      calls.push([after, reason]);
      return calls.length === 1 ? { body: body([ev(2, "b"), ev(3, "c")]) } : null;
    },
  });
  assert.deepEqual(calls, [[1, "gap"], [3, "closed"]]);
  assert.equal(text(f), "abc");
});

test("without a reconnect a read error reaches the caller", async () => {
  let segmentEnds = 0;
  await assert.rejects(
    pumpRunStream({
      body: body([ev(1, "a")], "error"),
      fold: fold(),
      onSegmentEnd: () => {
        segmentEnds += 1;
      },
    }),
    TypeError,
  );
  assert.equal(segmentEnds, 1, "the caller still commits what arrived");
});

/** Just enough of `window` and `document` for the wake detector. */
function fakeDom() {
  const listeners = new Map<string, Set<() => void>>();
  const on = (type: string, fn: () => void) => {
    if (!listeners.has(type)) listeners.set(type, new Set());
    listeners.get(type)!.add(fn);
  };
  const off = (type: string, fn: () => void) => listeners.get(type)?.delete(fn);
  const doc = { visibilityState: "visible", addEventListener: on, removeEventListener: off };
  const win = {
    setInterval: (fn: () => void, ms: number) => setInterval(fn, ms),
    clearInterval: (handle: ReturnType<typeof setInterval>) => clearInterval(handle),
    addEventListener: on,
    removeEventListener: off,
  };
  const globals = globalThis as Record<string, unknown>;
  globals.window = win;
  globals.document = doc;
  return {
    comeBack() {
      doc.visibilityState = "hidden";
      for (const fn of listeners.get("visibilitychange") ?? []) fn();
      doc.visibilityState = "visible";
      for (const fn of listeners.get("visibilitychange") ?? []) fn();
    },
    remove() {
      delete globals.window;
      delete globals.document;
    },
  };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

test("waking up on a connection that went quiet resumes at once, not after the stall window", async () => {
  const dom = fakeDom();
  const realNow = Date.now;
  let asleepMs = 0;
  Date.now = () => realNow() + asleepMs;
  try {
    const f = fold();
    const calls: Array<[number, RunStreamEndReason]> = [];
    const hang = new AbortController();
    const pumping = pumpRunStream({
      body: body([ev(1, "Before sleep.")], "hang", hang.signal),
      fold: f,
      // Far longer than the test: only the wake can end this segment.
      stallTimeoutMs: 60 * 60_000,
      reconnect: async (after, reason) => {
        calls.push([after, reason]);
        hang.abort();
        return calls.length === 1 ? { body: body([ev(2, " After.")]) } : null;
      },
    });
    await tick();
    asleepMs = 10 * 60_000;
    dom.comeBack();
    await pumping;
    assert.deepEqual(calls, [[1, "drop"], [2, "closed"]]);
    assert.equal(text(f), "Before sleep. After.");
  } finally {
    Date.now = realNow;
    dom.remove();
  }
});

test("coming back to a tab whose stream is still pinging keeps the connection", async () => {
  const dom = fakeDom();
  try {
    const calls: Array<[number, RunStreamEndReason]> = [];
    const leave = new AbortController();
    const pumping = pumpRunStream({
      body: body([ev(1, "Working")], "hang", leave.signal),
      fold: fold(),
      signal: leave.signal,
      stallTimeoutMs: 60 * 60_000,
      reconnect: async (after, reason) => {
        calls.push([after, reason]);
        return null;
      },
    });
    await tick();
    dom.comeBack();
    await tick();
    assert.deepEqual(calls, [], "a recent byte proves the connection alive");
    leave.abort();
    await pumping;
  } finally {
    dom.remove();
  }
});

/** The snapshot route's fold of the run's log so far. */
function catchUpTo(events: string[]) {
  const server = createRunFold({ agentMsgId: snapshotBubbleId("run1"), agentName: "", now: () => "", runId: "run1" });
  for (const event of events) server.applyChunk(event);
  const seed = rehydrateRunFoldSnapshot(server.snapshot(), { agentName: "A", time: "10:05" });
  return { seed, lastSeq: seed.cursor.lastAppliedSeq };
}

test("coming back after a drop jumps to the snapshot and streams only what follows", async () => {
  const f = fold();
  const delivered: string[] = [];
  let catchUps = 0;
  const calls: Array<[number, RunStreamEndReason]> = [];
  await pumpRunStream({
    body: body([ev(1, "Hello")], "error"),
    fold: f,
    reconnect: async (after, reason) => {
      calls.push([after, reason]);
      if (calls.length > 1) return null;
      // Seqs 2–4 happened while away; the stream opens after them.
      return {
        body: body([ev(5, " Still here.")]),
        catchUp: catchUpTo([ev(1, "Hello"), ev(2, ","), ev(3, " world"), ev(4, ".")]),
      };
    },
    onLines: (lines) => delivered.push(lines),
    onCatchUp: () => {
      catchUps += 1;
    },
  });
  assert.equal(catchUps, 1);
  assert.deepEqual(calls, [[1, "drop"], [5, "closed"]]);
  assert.equal(text(f), "Hello, world. Still here.");
  assert.equal(f.rows()[0].id, "a1", "the region keeps the send's bubble id");
  assert.ok(delivered.every((lines) => !lines.includes(" world")), "nothing missed was replayed");
});

test("a run that ended while away finalizes on its snapshot without another request", async () => {
  const f = fold();
  let resumes = 0;
  let catchUps = 0;
  await pumpRunStream({
    body: body([ev(1, "Hello")], "error"),
    fold: f,
    reconnect: async () => {
      resumes += 1;
      return { body: null, catchUp: { ...catchUpTo([ev(1, "Hello"), ev(2, ", all done.")]), status: "succeeded" } };
    },
    onCatchUp: () => {
      catchUps += 1;
    },
  });
  assert.equal(resumes, 1, "the pump stops on the snapshot instead of asking again");
  assert.equal(catchUps, 1);
  assert.equal(text(f), "Hello, all done.");
});

test("a drop resumed without a snapshot holds the replay until it has arrived", async () => {
  const f = fold();
  const delivered: string[] = [];
  const leave = new AbortController();
  let resumes = 0;
  const pumping = pumpRunStream({
    body: body([ev(1, "Hello")], "error"),
    fold: f,
    signal: leave.signal,
    reconnect: async () => {
      resumes += 1;
      if (resumes > 1) return null;
      // The backlog arrives chunk by chunk, then the run goes quiet (thinking).
      return { body: body([ev(2, ","), ev(3, " world"), ev(4, ".")], "hang", leave.signal), replays: true };
    },
    onLines: (lines) => delivered.push(lines),
  });
  await new Promise((resolve) => setTimeout(resolve, RUN_REPLAY_SETTLE_MS / 3));
  assert.equal(delivered.length, 1, "only the live first segment reached the caller so far");
  await new Promise((resolve) => setTimeout(resolve, RUN_REPLAY_SETTLE_MS * 2));
  assert.equal(delivered.length, 2, "the whole replay is handed over in one go");
  assert.ok(delivered[1].includes(",") && delivered[1].includes(" world") && delivered[1].includes("."));
  assert.equal(text(f), "Hello, world.");
  leave.abort();
  await pumping;
});

test("a resume with nothing missed streams live, unheld", async () => {
  const delivered: string[] = [];
  const leave = new AbortController();
  let resumes = 0;
  const pumping = pumpRunStream({
    body: body([ev(1, "Hello")], "error"),
    fold: fold(),
    signal: leave.signal,
    reconnect: async () => (++resumes > 1 ? null : { body: body([ev(2, " live")], "hang", leave.signal) }),
    onLines: (lines) => delivered.push(lines),
  });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(delivered.length, 2, "the live event reached the caller at once");
  leave.abort();
  await pumping;
});

test("a held replay that closes is handed over before the segment's commit", async () => {
  const order: string[] = [];
  await pumpRunStream({
    body: body([ev(1, "a"), ev(2, "b"), ev(3, "c")]),
    fold: fold(),
    holdReplay: true,
    reconnect: async () => null,
    onLines: (lines) => order.push(`lines:${(lines.match(/run-event/g) ?? []).length}`),
    onSegmentEnd: () => order.push("commit"),
  });
  assert.deepEqual(order, ["lines:3", "commit"]);
});
