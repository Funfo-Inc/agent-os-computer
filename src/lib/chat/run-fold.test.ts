import assert from "node:assert/strict";
import { test } from "node:test";

import {
  commitRunFoldRegion,
  createRunFold,
  rehydrateRunFoldSnapshot,
  snapshotBubbleId,
} from "./run-fold";
import {
  AGENT_OS_QUEUED_RUN_MARKER,
  AGENT_OS_QUEUED_THREAD_RUN_MARKER,
} from "@/components/chat/message-transforms";
import type { ChatMessage } from "@/components/shell/types";

// The runtime stores every durable-run event as an SSE payload prefixed with
// a seq marker (`normalizeEventPayload` in the runtime). A rejoining client
// folds those payloads — server-side for the catch-up, then live for the tail
// — so these helpers build the exact wire shape.
function event(seq: number, frame: Record<string, unknown>): string {
  return `event: run-event\ndata: ${JSON.stringify({ seq })}\n\ndata: ${JSON.stringify(frame)}\n\n`;
}

function textDelta(seq: number, text: string): string {
  return event(seq, { type: "text-delta", payload: { text } });
}

function toolStart(seq: number, toolCallId: string, name: string): string {
  return event(seq, {
    type: "tool-call",
    payload: { toolCallId, toolName: name, args: { path: "a.ts" } },
  });
}

function toolResult(seq: number, toolCallId: string, output: unknown): string {
  return event(seq, { type: "tool-result", payload: { toolCallId, result: output } });
}

function newFold(agentMsgId = "agent_reconnect_run1") {
  return createRunFold({
    agentMsgId,
    agentName: "Claude Code",
    now: () => "10:00",
    runId: "run1",
  });
}

function shape(rows: ChatMessage[]): string[] {
  return rows.map((row) => {
    if (row.toolCall) return `tool:${row.toolCall.name}:${row.toolCall.status}`;
    if (row.approval) return `approval:${row.approval.name}`;
    return `text:${row.body}`;
  });
}

test("interleaved text and tools fold in emission order", () => {
  const fold = newFold();
  fold.applyChunk(textDelta(1, "Let me "));
  fold.applyChunk(textDelta(2, "look."));
  fold.applyChunk(toolStart(3, "call-a", "read_file"));
  fold.applyChunk(toolResult(4, "call-a", { ok: true }));
  fold.applyChunk(textDelta(5, "Found it."));
  fold.applyChunk(toolStart(6, "call-b", "write_file"));
  fold.applyChunk(toolResult(7, "call-b", { ok: true }));
  fold.applyChunk(textDelta(8, "Done."));
  fold.finalize();

  // This is the whole point of the region model: the answer's steps stay in
  // the order the agent produced them, with each tool card between the text
  // that preceded and followed it.
  assert.deepEqual(shape(fold.rows()), [
    "text:Let me look.",
    "tool:read_file:ok",
    "text:Found it.",
    "tool:write_file:ok",
    "text:Done.",
  ]);
});

test("a run queued behind this chat's own reply gets the thread-wait marker", () => {
  // The runtime tags the queued status with `behind: "thread"` when the run
  // is waiting on the per-thread lock (the previous reply is still running),
  // and leaves it bare when it is waiting for a slot. The two render with
  // different sentences, so they must fold to different sentinels.
  const behindThread = newFold();
  behindThread.applyChunk(event(1, { type: "status", status: "queued", behind: "thread" }));
  assert.deepEqual(shape(behindThread.rows()), [`text:${AGENT_OS_QUEUED_THREAD_RUN_MARKER}`]);

  const behindSlot = newFold();
  behindSlot.applyChunk(event(1, { type: "status", status: "queued" }));
  assert.deepEqual(shape(behindSlot.rows()), [`text:${AGENT_OS_QUEUED_RUN_MARKER}`]);

  // Either placeholder clears the moment the answer starts.
  behindThread.applyChunk(event(2, { type: "status", status: "running" }));
  behindThread.applyChunk(textDelta(3, "On it."));
  assert.deepEqual(shape(behindThread.rows()), ["text:On it."]);
});

test("the cursor only advances past events whose payload was applied", () => {
  const fold = newFold();
  fold.applyChunk(textDelta(1, "one"));
  fold.applyChunk(textDelta(2, "two"));
  assert.equal(fold.lastAppliedSeq(), 2);

  // A marker with no payload yet (the chunk boundary landed between them)
  // must NOT advance the cursor — resuming past it would lose the event.
  fold.applyChunk(`event: run-event\ndata: ${JSON.stringify({ seq: 3 })}\n\n`);
  assert.equal(fold.lastAppliedSeq(), 2);

  fold.applyChunk(`data: ${JSON.stringify({ type: "text-delta", payload: { text: "!" } })}\n`);
  assert.equal(fold.lastAppliedSeq(), 3);
  assert.deepEqual(shape(fold.rows()), ["text:onetwo!"]);
});

test("a snapshot resumes into the same turn with no duplication", () => {
  const first = newFold();
  first.applyChunk(textDelta(1, "Reading"));
  first.applyChunk(toolStart(2, "call-a", "read_file"));
  const snapshot = first.snapshot();
  assert.equal(snapshot.cursor.lastAppliedSeq, 2);
  assert.deepEqual(shape(snapshot.rows), ["text:Reading", "tool:read_file:running"]);

  // What a rejoining client does: seed from the server-rendered snapshot and
  // stream only `?after=lastSeq`.
  const resumed = createRunFold({
    agentMsgId: "agent_reconnect_run1",
    agentName: "Claude Code",
    now: () => "10:00",
    runId: "run1",
    seed: snapshot,
  });
  resumed.applyChunk(toolResult(3, "call-a", { lines: 12 }));
  resumed.applyChunk(textDelta(4, " — done."));
  resumed.finalize();

  assert.deepEqual(shape(resumed.rows()), [
    "text:Reading",
    // The result lands on the row the snapshot already carried, rather than
    // appending a second card for the same call.
    "tool:read_file:ok",
    "text: — done.",
  ]);
});

test("a resumed fold continues text in a new bubble, never re-typing the old one", () => {
  const first = newFold();
  first.applyChunk(textDelta(1, "Half a sentence"));
  const resumed = createRunFold({
    agentMsgId: "agent_reconnect_run1",
    agentName: "Claude Code",
    now: () => "10:00",
    runId: "run1",
    seed: first.snapshot(),
  });
  // The active text bubble survives the handoff, so the tail appends to it.
  resumed.applyChunk(textDelta(2, " and the rest."));
  assert.deepEqual(shape(resumed.rows()), ["text:Half a sentence and the rest."]);
});

test("every row carries the run id so hydration can spot the live region", () => {
  const fold = newFold();
  fold.applyChunk(textDelta(1, "hi"));
  fold.applyChunk(toolStart(2, "call-a", "read_file"));
  fold.applyChunk(toolResult(3, "call-a", {}));
  fold.applyChunk(textDelta(4, "bye"));
  for (const row of fold.rows()) {
    assert.equal(row.runId, "run1", `row ${row.id} is missing its runId`);
  }
});

test("an approval card lands where its event did", () => {
  const fold = newFold();
  fold.applyChunk(textDelta(1, "About to run a command."));
  fold.applyChunk(
    event(2, {
      type: "funfo-approval",
      payload: {
        approvalId: "ap-1",
        runId: "run1",
        toolCallId: "call-x",
        toolName: "bash",
        args: { cmd: "ls" },
      },
    }),
  );
  fold.applyChunk(textDelta(3, "Approved, continuing."));
  assert.deepEqual(shape(fold.rows()), [
    "text:About to run a command.",
    "approval:bash",
    "text:Approved, continuing.",
  ]);
});

test("a replayed approval frame updates the card instead of adding a second", () => {
  const fold = newFold();
  const frame = event(1, {
    type: "funfo-approval",
    payload: {
      approvalId: "ap-1",
      runId: "run1",
      toolCallId: "call-x",
      toolName: "bash",
      args: { cmd: "ls" },
    },
  });
  fold.applyChunk(frame);
  fold.applyChunk(frame);
  assert.deepEqual(shape(fold.rows()), ["approval:bash"]);
});

test("the first content of the turn consumes the placeholder bubble", () => {
  const toolFirst = newFold();
  toolFirst.applyChunk(toolStart(1, "call-a", "read_file"));
  // No empty agent row above the card.
  assert.deepEqual(shape(toolFirst.rows()), ["tool:read_file:running"]);
  assert.equal(toolFirst.rows()[0].id, "agent_reconnect_run1_tool_call-a");

  const textFirst = newFold();
  textFirst.applyChunk(textDelta(1, "hello"));
  assert.equal(textFirst.rows().length, 1);
  assert.equal(textFirst.rows()[0].id, "agent_reconnect_run1");
});

test("finalize drops an empty reconnect shell but keeps a real turn", () => {
  const empty = newFold();
  empty.finalize();
  assert.deepEqual(empty.rows(), []);

  const withContent = newFold();
  withContent.applyChunk(textDelta(1, "something"));
  withContent.finalize();
  assert.equal(withContent.rows().length, 1);
  assert.equal(withContent.rows()[0].status, "complete");
});

test("finalize heals a tool the stream never resulted", () => {
  const fold = newFold();
  fold.applyChunk(toolStart(1, "call-a", "read_file"));
  fold.applyChunk(textDelta(2, "moved on"));
  fold.finalize();
  assert.deepEqual(shape(fold.rows()), ["tool:read_file:ok", "text:moved on"]);
});

test("takeChanged reports and clears, so commits only happen on real changes", () => {
  const fold = newFold();
  assert.equal(fold.takeChanged(), false);
  fold.applyChunk(textDelta(1, "x"));
  assert.equal(fold.takeChanged(), true);
  assert.equal(fold.takeChanged(), false);
  // Heartbeats and unparseable lines must not schedule a commit.
  fold.applyChunk(": ping\n\n");
  assert.equal(fold.takeChanged(), false);
});

test("commitRunFoldRegion replaces the region in place, keeping the transcript around it", () => {
  const committed: ChatMessage[] = [
    { id: "u1", author: "You", role: "human", time: "10:00", body: "do it" },
  ];
  const placeholder: ChatMessage = {
    id: "agent_reconnect_run1",
    author: "Agent",
    role: "agent",
    time: "10:00",
    body: "",
    status: "streaming",
  };
  const trailing: ChatMessage = {
    id: "u2",
    author: "You",
    role: "human",
    time: "10:05",
    body: "and this too",
  };
  const messages = [...committed, placeholder, trailing];

  const fold = newFold();
  fold.applyChunk(textDelta(1, "working"));
  fold.applyChunk(toolStart(2, "call-a", "read_file"));

  const next = commitRunFoldRegion(messages, "agent_reconnect_run1", fold.rows());
  assert.deepEqual(
    next.map((row) => row.id),
    [
      "u1",
      "agent_reconnect_run1",
      "agent_reconnect_run1_tool_call-a",
      // A message the user sent while the turn was still running stays after
      // the region rather than being swallowed by it.
      "u2",
    ],
  );
});

test("commitRunFoldRegion appends when the region is not on screen yet", () => {
  const messages: ChatMessage[] = [
    { id: "u1", author: "You", role: "human", time: "10:00", body: "do it" },
  ];
  const fold = newFold();
  fold.applyChunk(textDelta(1, "working"));
  const next = commitRunFoldRegion(messages, "agent_reconnect_run1", fold.rows());
  assert.deepEqual(next.map((row) => row.id), ["u1", "agent_reconnect_run1"]);
});

test("commitRunFoldRegion collapses a region the transcript had scattered", () => {
  // Defensive: if anything ever interleaves rows into the region, the next
  // commit pulls them back into one block at the region's first position.
  const messages: ChatMessage[] = [
    { id: "agent_reconnect_run1", author: "A", role: "agent", time: "10:00", body: "one" },
    { id: "stray", author: "You", role: "human", time: "10:01", body: "stray" },
    {
      id: "agent_reconnect_run1_text_2",
      author: "A",
      role: "agent",
      time: "10:02",
      body: "two",
    },
  ];
  const rows: ChatMessage[] = [
    { id: "agent_reconnect_run1", author: "A", role: "agent", time: "10:00", body: "one" },
    {
      id: "agent_reconnect_run1_text_2",
      author: "A",
      role: "agent",
      time: "10:02",
      body: "two",
    },
  ];
  const next = commitRunFoldRegion(messages, "agent_reconnect_run1", rows);
  assert.deepEqual(next.map((row) => row.id), [
    "agent_reconnect_run1",
    "agent_reconnect_run1_text_2",
    "stray",
  ]);
});

test("rehydrateRunFoldSnapshot stamps display strings without touching system rows", () => {
  // The snapshot route folds with empty display strings: the agent's name
  // belongs to the client's conversation and a server-formatted time would
  // carry the server's zone.
  const serverFold = createRunFold({
    agentMsgId: "agent_reconnect_run1",
    agentName: "",
    now: () => "",
    runId: "run1",
  });
  serverFold.applyChunk(textDelta(1, "hello"));
  serverFold.applyChunk(event(2, { type: "error", error: { message: "boom" } }));

  const rehydrated = rehydrateRunFoldSnapshot(serverFold.snapshot(), {
    agentName: "Claude Code",
    time: "09:30",
  });
  const [text, error] = rehydrated.rows;
  assert.equal(text.author, "Claude Code");
  assert.equal(text.time, "09:30");
  assert.equal(error.author, "system");
  assert.equal(error.time, "09:30");
});

test("a seeded fold starts dirty so the catch-up paints before any tail arrives", () => {
  const first = newFold();
  first.applyChunk(textDelta(1, "already happened"));
  const resumed = createRunFold({
    agentMsgId: "agent_reconnect_run1",
    agentName: "Claude Code",
    now: () => "10:00",
    runId: "run1",
    seed: first.snapshot(),
  });
  // The run may have finished between the snapshot and the stream opening, so
  // there is no tail event to trigger the first commit.
  assert.equal(resumed.takeChanged(), true);
  assert.deepEqual(shape(resumed.rows()), ["text:already happened"]);
});

test("each row is stamped with the time its step happened, not turn start", () => {
  let minute = 0;
  const fold = createRunFold({
    agentMsgId: "agent_reconnect_run1",
    agentName: "Claude Code",
    now: () => `10:0${minute}`,
    runId: "run1",
  });
  fold.applyChunk(textDelta(1, "step one"));
  minute = 1;
  fold.applyChunk(toolStart(2, "tc-1", "read_file"));
  minute = 2;
  fold.applyChunk(toolResult(3, "tc-1", {}));
  fold.applyChunk(textDelta(4, "step two"));
  const times = fold.rows().map((row) => row.time);
  assert.deepEqual(times, ["10:00", "10:01", "10:02"]);
});

/** The chunk shape Mastra's tool `writer` puts on the PARENT's stream. */
function dispatchProgress(
  seq: number,
  toolCallId: string,
  progress: Record<string, unknown>,
): string {
  return event(seq, {
    type: "tool-output",
    payload: {
      toolCallId,
      toolName: "agent_run",
      output: { funfo_dispatch_progress: true, ...progress },
    },
  });
}

test("dispatch progress lands on the running tool call without settling it", () => {
  const fold = newFold();
  fold.applyChunk(toolStart(1, "call-a", "agent_run"));
  fold.applyChunk(
    dispatchProgress(2, "call-a", {
      dispatch_id: "d-1",
      agent: "researcher",
      step: null,
      step_index: 0,
    }),
  );
  let rows = fold.rows();
  assert.deepEqual(shape(rows), ["tool:agent_run:running"]);
  // A pre-0.127.0 runtime sends no phase: the card reads it as running.
  assert.deepEqual(rows[0].toolCall?.dispatch, {
    id: "d-1",
    agent: "researcher",
    step: null,
    stepIndex: 0,
    stepArgs: null,
    phase: null,
    queuePosition: null,
  });

  // Waiting in the dispatch pool: the phase and the place in line ride along,
  // and the call stays running rather than settling.
  fold.applyChunk(
    dispatchProgress(3, "call-a", {
      dispatch_id: "d-1",
      agent: "researcher",
      step: null,
      step_index: 0,
      phase: "queued",
      queue_position: 2,
      queue_reason: "slots",
    }),
  );
  rows = fold.rows();
  assert.deepEqual(shape(rows), ["tool:agent_run:running"]);
  assert.equal(rows[0].toolCall?.dispatch?.phase, "queued");
  assert.equal(rows[0].toolCall?.dispatch?.queuePosition, 2);

  // Admitted: running, and the queue position is gone with the wait.
  fold.applyChunk(
    dispatchProgress(4, "call-a", {
      dispatch_id: "d-1",
      agent: "researcher",
      step: null,
      step_index: 0,
      phase: "running",
    }),
  );
  rows = fold.rows();
  assert.equal(rows[0].toolCall?.dispatch?.phase, "running");
  assert.equal(rows[0].toolCall?.dispatch?.queuePosition, null);

  fold.applyChunk(
    dispatchProgress(3, "call-a", {
      dispatch_id: "d-1",
      agent: "researcher",
      step: "lark_message_search",
      step_index: 1,
      step_args: { query: "invoice files" },
    }),
  );
  rows = fold.rows();
  // Still one row, still running — a progress update is not a second call.
  assert.deepEqual(shape(rows), ["tool:agent_run:running"]);
  assert.equal(rows[0].toolCall?.dispatch?.step, "lark_message_search");
  assert.equal(rows[0].toolCall?.dispatch?.stepIndex, 1);
  assert.deepEqual(rows[0].toolCall?.dispatch?.stepArgs, { query: "invoice files" });
  // The tool's own args survive the update.
  assert.deepEqual(rows[0].toolCall?.input, { path: "a.ts" });

  fold.applyChunk(
    dispatchProgress(4, "call-a", {
      dispatch_id: "d-1",
      agent: "researcher",
      step: "agent_list",
      step_index: 2,
    }),
  );
  rows = fold.rows();
  // Args describe THEIR step: an args-less step must not wear the previous
  // step's detail ("Agent List · invoice files" would be a lie).
  assert.equal(rows[0].toolCall?.dispatch?.step, "agent_list");
  assert.equal(rows[0].toolCall?.dispatch?.stepArgs, null);
});

test("a late progress update cannot re-open a settled dispatch", () => {
  const fold = newFold();
  fold.applyChunk(toolStart(1, "call-a", "agent_run"));
  fold.applyChunk(toolResult(2, "call-a", { status: "succeeded" }));
  fold.applyChunk(
    dispatchProgress(3, "call-a", {
      dispatch_id: "d-1",
      agent: "researcher",
      step: "drive_download",
      step_index: 9,
    }),
  );
  const rows = fold.rows();
  // Settled stays settled: an out-of-order update must not put a finished
  // teammate back to work, or the card would spin forever.
  assert.deepEqual(shape(rows), ["tool:agent_run:ok"]);
  assert.deepEqual(rows[0].toolCall?.output, { status: "succeeded" });
});

test("another tool's writer output is ignored, not read as a result", () => {
  const fold = newFold();
  fold.applyChunk(toolStart(1, "call-a", "browser_open"));
  // `tool-output` is a tool talking while it runs. Before the guard, any
  // chunk whose type contained "output" settled the card on its payload.
  fold.applyChunk(
    event(2, {
      type: "tool-output",
      payload: { toolCallId: "call-a", toolName: "browser_open", output: { pct: 40 } },
    }),
  );
  const rows = fold.rows();
  assert.deepEqual(shape(rows), ["tool:browser_open:running"]);
  assert.equal(rows[0].toolCall?.output, undefined);
  assert.equal(rows[0].toolCall?.dispatch, undefined);
});

test("strictSeq freezes on a seq gap and replays cleanly after a resume", () => {
  const fold = createRunFold({
    agentMsgId: "agent_reconnect_run1",
    agentName: "A",
    now: () => "10:00",
    runId: "run1",
    strictSeq: true,
  });
  fold.applyChunk(toolStart(1, "call-a", "read_file"));
  // Seq 2 (the tool result) was lost by the transport — the marker jumps to
  // 3. Nothing at or past the hole may apply, or a cursor resume could never
  // recover the missing event.
  fold.applyChunk(textDelta(3, "Done."));
  assert.equal(fold.hasSeqGap(), true);
  assert.equal(fold.lastAppliedSeq(), 1);
  assert.deepEqual(shape(fold.rows()), ["tool:read_file:running"]);

  // While frozen, later chunks are swallowed wholesale.
  fold.applyChunk(textDelta(4, "More."));
  assert.deepEqual(shape(fold.rows()), ["tool:read_file:running"]);

  // The resume replays from the cursor with the hole filled in.
  fold.resumeAfterSeqGap();
  fold.applyChunk(toolResult(2, "call-a", { ok: true }));
  fold.applyChunk(textDelta(3, "Done."));
  fold.applyChunk(textDelta(4, " More."));
  assert.equal(fold.hasSeqGap(), false);
  assert.equal(fold.lastAppliedSeq(), 4);
  assert.deepEqual(shape(fold.rows()), ["tool:read_file:ok", "text:Done. More."]);
});

test("a tolerated gap is accepted once instead of freezing forever", () => {
  const fold = createRunFold({
    agentMsgId: "agent_reconnect_run1",
    agentName: "A",
    now: () => "10:00",
    runId: "run1",
    strictSeq: true,
  });
  fold.applyChunk(textDelta(1, "one"));
  fold.applyChunk(textDelta(3, "three"));
  assert.equal(fold.hasSeqGap(), true);

  // The caller resumed, and the replay hit the same hole: seq 2 is gone for
  // good (a torn write from a crashed runtime). Tolerating lets the turn
  // keep rendering rather than looping on resume.
  fold.resumeAfterSeqGap({ tolerate: true });
  fold.applyChunk(textDelta(3, "three"));
  assert.equal(fold.hasSeqGap(), false);
  assert.equal(fold.lastAppliedSeq(), 3);
  assert.deepEqual(shape(fold.rows()), ["text:onethree"]);

  // The tolerance was one-shot: a fresh gap later freezes again.
  fold.applyChunk(textDelta(6, "six"));
  assert.equal(fold.hasSeqGap(), true);
});

test("without strictSeq a gap folds through, as it always did", () => {
  const fold = newFold();
  fold.applyChunk(textDelta(1, "one"));
  fold.applyChunk(textDelta(3, "three"));
  assert.equal(fold.hasSeqGap(), false);
  assert.equal(fold.lastAppliedSeq(), 3);
  assert.deepEqual(shape(fold.rows()), ["text:onethree"]);
});


test("dispatch activity survives snapshot resume and remains on the saved result", () => {
  const fold = newFold();
  const progress = { started_at: 1000, finished_at: null, step_count: 1,
    steps: [{ tool: "web_search", error: false }] };
  fold.applyChunk(toolStart(1, "dispatch", "agent_run"));
  fold.applyChunk(dispatchProgress(2, "dispatch", {
    dispatch_id: "d-1", agent: "dana", step: "web_search", step_index: 1, progress,
  }));
  const snapshot = JSON.parse(JSON.stringify(fold.snapshot()));
  assert.deepEqual(snapshot.rows[0].toolCall.dispatch.progress, progress);
  const restored = createRunFold({ agentMsgId: "agent1", agentName: "A", now: () => "10:00", seed: snapshot });
  const saved = { status: "succeeded", result_text: "Done", progress: { ...progress, finished_at: 5000 } };
  restored.applyChunk(toolResult(3, "dispatch", saved));
  assert.deepEqual(restored.rows()[0].toolCall?.output, saved);
});

test("every streamed text bubble is stamped with when its writing began", () => {
  const fold = newFold();
  const before = Date.now();
  fold.applyChunk(textDelta(1, "Let me look."));
  fold.applyChunk(toolStart(2, "call-a", "read_file"));
  fold.applyChunk(toolResult(3, "call-a", { ok: true }));
  fold.applyChunk(textDelta(4, "Found it."));
  const texts = fold.rows().filter((row) => !row.toolCall);
  assert.equal(texts.length, 2);
  for (const row of texts) {
    const stamped = Date.parse(row.createdAt ?? "");
    assert.ok(stamped >= before && stamped <= Date.now(), `${row.id} createdAt ${row.createdAt}`);
  }
});

/** What the snapshot route folds: the run's whole log, under the rejoin bubble id. */
function serverSnapshot(chunks: string[]) {
  const server = createRunFold({
    agentMsgId: snapshotBubbleId("run1"),
    agentName: "",
    now: () => "",
    runId: "run1",
  });
  for (const chunk of chunks) server.applyChunk(chunk);
  return rehydrateRunFoldSnapshot(server.snapshot(), { agentName: "Claude Code", time: "11:30" });
}

test("reseed jumps a send's fold to the server's snapshot under its own row ids", () => {
  // A send's own bubble, not the rejoin id the snapshot is keyed off.
  const live = createRunFold({ agentMsgId: "m_1_a", agentName: "Claude Code", now: () => "10:00", runId: "run1" });
  live.applyChunk(textDelta(1, "Reading"));
  live.takeChanged();
  // While the viewer was away: a tool ran, and the reply went on.
  const snapshot = serverSnapshot([
    textDelta(1, "Reading"),
    toolStart(2, "call-a", "read_file"),
    toolResult(3, "call-a", { lines: 12 }),
    textDelta(4, "Found it"),
  ]);
  assert.equal(live.reseed(snapshot), true);
  assert.equal(live.takeChanged(), true, "the jump is one commit");
  assert.deepEqual(shape(live.rows()), ["text:Reading", "tool:read_file:ok", "text:Found it"]);
  assert.deepEqual(
    live.rows().map((row) => row.id),
    ["m_1_a", "m_1_a_tool_call-a", "m_1_a_text_2"],
    "the region keeps this fold's ids, so React keeps its rows",
  );
  assert.equal(live.rows()[0].time, "10:00", "a row the view already showed keeps its time");
  assert.equal(live.lastAppliedSeq(), 4);
  // The tail continues the active bubble from the snapshot's cursor.
  live.applyChunk(textDelta(5, " — done."));
  assert.deepEqual(shape(live.rows()), ["text:Reading", "tool:read_file:ok", "text:Found it — done."]);
});

test("reseed ignores a snapshot that is not ahead of the fold", () => {
  const live = newFold();
  live.applyChunk(textDelta(1, "Hello"));
  live.applyChunk(textDelta(2, " there"));
  assert.equal(live.reseed(serverSnapshot([textDelta(1, "Hello")])), false);
  assert.equal(live.reseed(serverSnapshot([textDelta(1, "Hello"), textDelta(2, " there")])), false);
  assert.deepEqual(shape(live.rows()), ["text:Hello there"]);
});

test("reseed reports tools that finished while away, once, and none the view saw finish", () => {
  const settled: string[] = [];
  const live = createRunFold({
    agentMsgId: snapshotBubbleId("run1"),
    agentName: "Claude Code",
    now: () => "10:00",
    runId: "run1",
    onToolSettled: (name, id) => settled.push(`${name}:${id}`),
  });
  live.applyChunk(toolStart(1, "call-a", "write_file"));
  live.applyChunk(toolResult(2, "call-a", { ok: true }));
  live.applyChunk(toolStart(3, "call-b", "agent_update"));
  assert.deepEqual(settled, ["write_file:call-a"]);
  const snapshot = serverSnapshot([
    toolStart(1, "call-a", "write_file"),
    toolResult(2, "call-a", { ok: true }),
    toolStart(3, "call-b", "agent_update"),
    toolResult(4, "call-b", { ok: true }),
    toolStart(5, "call-c", "skill_upsert"),
  ]);
  assert.equal(live.reseed(snapshot), true);
  assert.deepEqual(settled, ["write_file:call-a", "agent_update:call-b"]);
  // The still-running call settles from the tail like any other.
  live.applyChunk(toolResult(6, "call-c", { ok: true }));
  assert.deepEqual(settled, ["write_file:call-a", "agent_update:call-b", "skill_upsert:call-c"]);
});

test("reseed clears a seq-gap freeze so the tail past the snapshot applies", () => {
  const live = createRunFold({
    agentMsgId: snapshotBubbleId("run1"),
    agentName: "Claude Code",
    now: () => "10:00",
    runId: "run1",
    strictSeq: true,
  });
  live.applyChunk(textDelta(1, "a"));
  live.applyChunk(textDelta(3, "c"));
  assert.equal(live.hasSeqGap(), true);
  assert.equal(live.reseed(serverSnapshot([textDelta(1, "a"), textDelta(2, "b"), textDelta(3, "c")])), true);
  assert.equal(live.hasSeqGap(), false);
  live.applyChunk(textDelta(4, "d"));
  assert.deepEqual(shape(live.rows()), ["text:abcd"]);
});

// --- messages steered into the running reply --------------------------------

/** Core's frame for a steered message, at the point the agent read it. */
function steerRead(seq: number, id: string, contents: unknown): string {
  return event(seq, {
    type: "data-user-message",
    data: { id, type: "user", tagName: "user", contents, createdAt: "2026-11-14T03:00:00.000Z" },
    transient: true,
  });
}

/** The agent computer's frame for steers the run gave back unread. */
function steerWithdrawn(seq: number, ids: string[]): string {
  return event(seq, { type: "data-steer-withdrawn", data: { ids } });
}

function steerShape(rows: ChatMessage[]): string[] {
  return rows.map((row) => (row.steerId ? `steer:${row.body}` : shape([row])[0]));
}

test("a steered message is drawn where the agent read it, and its answer opens a new bubble", () => {
  const settled: string[] = [];
  const fold = createRunFold({
    agentMsgId: "agent_reconnect_run1",
    agentName: "Claude Code",
    now: () => "10:00",
    runId: "run1",
    onSteerSettled: (id, outcome) => settled.push(`${id}:${outcome}`),
  });
  fold.applyChunk(textDelta(1, "Working on the report."));
  fold.applyChunk(steerRead(2, "sig-1", "Use the Q3 numbers instead"));
  fold.applyChunk(textDelta(3, "Switching to Q3."));
  fold.finalize();

  assert.deepEqual(steerShape(fold.rows()), [
    "text:Working on the report.",
    "steer:Use the Q3 numbers instead",
    "text:Switching to Q3.",
  ]);
  const row = fold.rows()[1];
  assert.equal(row.role, "human");
  assert.equal(row.author, "You");
  assert.equal(row.steerId, "sig-1");
  assert.equal(row.runId, "run1");
  assert.equal(row.createdAt, "2026-11-14T03:00:00.000Z");
  // It is the sender's row: finishing the reply must not stamp it as a step.
  assert.equal(row.status, undefined);
  // Every row of the region is keyed off the bubble, the steered one too.
  assert.ok(fold.rows().every((r) => r.id === "agent_reconnect_run1" || r.id.startsWith("agent_reconnect_run1_")));
  assert.deepEqual(settled, ["sig-1:read"]);
});

test("a steered message with parts keeps only its words, and never leaks into the agent's text", () => {
  const fold = newFold();
  fold.applyChunk(textDelta(1, "One."));
  fold.applyChunk(
    steerRead(2, "sig-1", [
      { type: "text", text: "first line" },
      { type: "file", data: "AAAA", mediaType: "image/png" },
      { type: "text", text: "second line" },
    ]),
  );
  fold.finalize();
  assert.deepEqual(steerShape(fold.rows()), ["text:One.", "steer:first line\nsecond line"]);
});

test("a steer read before the turn showed anything sits above the still-empty bubble", () => {
  const fold = newFold();
  fold.applyChunk(steerRead(1, "sig-1", "Actually, in Japanese please"));
  assert.deepEqual(fold.rows().map((row) => row.id), [
    "agent_reconnect_run1_steer_sig-1",
    "agent_reconnect_run1",
  ]);
  fold.applyChunk(textDelta(2, "はい。"));
  fold.finalize();
  assert.deepEqual(steerShape(fold.rows()), ["steer:Actually, in Japanese please", "text:はい。"]);
});

test("a replayed steer frame does not draw the message twice", () => {
  const fold = newFold();
  fold.applyChunk(textDelta(1, "One."));
  fold.applyChunk(steerRead(2, "sig-1", "again"));
  fold.applyChunk(steerRead(2, "sig-1", "again"));
  assert.equal(fold.rows().filter((row) => row.steerId === "sig-1").length, 1);
});

test("a withdrawn steer draws nothing and is reported once", () => {
  const settled: string[] = [];
  const fold = createRunFold({
    agentMsgId: "agent_reconnect_run1",
    agentName: "Claude Code",
    now: () => "10:00",
    runId: "run1",
    onSteerSettled: (id, outcome) => settled.push(`${id}:${outcome}`),
  });
  fold.applyChunk(textDelta(1, "Done."));
  fold.applyChunk(steerWithdrawn(2, ["sig-1", "sig-2"]));
  fold.applyChunk(steerWithdrawn(3, ["sig-1"]));
  fold.finalize();
  assert.deepEqual(steerShape(fold.rows()), ["text:Done."]);
  assert.deepEqual(settled, ["sig-1:withdrawn", "sig-2:withdrawn"]);
  assert.deepEqual(fold.snapshot().cursor.steerWithdrawnIds, ["sig-1", "sig-2"]);
});

test("a fold seeded from a snapshot reports the steers the snapshot already settled", () => {
  // The server folds the run's log into a snapshot; a client that joins from
  // it never sees the frames themselves, and its composer still has to hear.
  const server = createRunFold({ agentMsgId: snapshotBubbleId("run1"), agentName: "", now: () => "", runId: "run1" });
  server.applyChunk(textDelta(1, "Working."));
  server.applyChunk(steerRead(2, "sig-read", "also this"));
  server.applyChunk(steerWithdrawn(3, ["sig-back"]));

  const settled: string[] = [];
  const client = createRunFold({
    agentMsgId: snapshotBubbleId("run1"),
    agentName: "Claude Code",
    now: () => "10:00",
    runId: "run1",
    seed: rehydrateRunFoldSnapshot(server.snapshot(), { agentName: "Claude Code", time: "10:00" }),
    onSteerSettled: (id, outcome) => settled.push(`${id}:${outcome}`),
  });
  assert.deepEqual(settled.sort(), ["sig-back:withdrawn", "sig-read:read"]);
  // The steered row keeps its own author through the display re-stamp.
  assert.equal(client.rows().find((row) => row.steerId)?.author, "You");
});

test("jumping to a snapshot reports the steers settled while the viewer was away", () => {
  const server = createRunFold({ agentMsgId: snapshotBubbleId("run1"), agentName: "", now: () => "", runId: "run1" });
  server.applyChunk(textDelta(1, "Working."));
  server.applyChunk(steerRead(2, "sig-read", "also this"));
  server.applyChunk(textDelta(3, "On it."));

  const settled: string[] = [];
  const client = createRunFold({
    agentMsgId: "m_1_a",
    agentName: "Claude Code",
    now: () => "10:00",
    runId: "run1",
    onSteerSettled: (id, outcome) => settled.push(`${id}:${outcome}`),
  });
  client.applyChunk(textDelta(1, "Working."));
  assert.equal(client.reseed(server.snapshot()), true);
  assert.deepEqual(settled, ["sig-read:read"]);
  // Re-keyed under this view's bubble like every other row of the region.
  assert.deepEqual(client.rows().map((row) => row.id), ["m_1_a", "m_1_a_steer_sig-read", "m_1_a_text_2"]);
});

test("a steered row wears the sender of the message its turn began with", () => {
  const fold = newFold();
  fold.applyChunk(textDelta(1, "Working."));
  fold.applyChunk(steerRead(2, "sig-1", "one more thing"));
  const messages: ChatMessage[] = [
    { id: "u0", author: "You", role: "human", time: "09:00", body: "earlier", senderIsOwner: true },
    { id: "a0", author: "Claude Code", role: "agent", time: "09:01", body: "done" },
    {
      id: "u1",
      author: "You",
      role: "human",
      time: "10:00",
      body: "write the report",
      senderIsOwner: false,
      senderUserId: "member-1",
      senderLabel: "Mika",
      senderAvatarUrl: "https://example.test/mika.png",
    },
  ];
  const next = commitRunFoldRegion(messages, "agent_reconnect_run1", fold.rows());
  const steered = next.find((row) => row.steerId === "sig-1");
  assert.equal(steered?.senderUserId, "member-1");
  assert.equal(steered?.senderLabel, "Mika");
  assert.equal(steered?.senderIsOwner, false);
  // Committing again (every stream tick does) keeps it, and reads the same starter.
  const again = commitRunFoldRegion(next, "agent_reconnect_run1", fold.rows());
  assert.equal(again.find((row) => row.steerId === "sig-1")?.senderLabel, "Mika");
});
