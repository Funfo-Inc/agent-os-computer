import assert from "node:assert/strict";
import { test } from "node:test";

import {
  extractMastraTextDelta,
  extractRunEventSeq,
  extractSteerEvents,
} from "./stream-parsers";

// The runtime prefixes every durable-run event with a marker frame
// (`normalizeEventPayload` in apps/mastra-runtime/src/background-runs-util.ts):
//
//   event: run-event
//   data: {"seq":N}
//
//   <original SSE frame>
//
// The browser resumes a dropped stream with `?after=<seq>`, so this parser
// must match exactly the marker's data line and nothing else — matching a
// real payload would advance the cursor past unapplied events (lost text),
// missing the marker would replay applied events (duplicated text).

test("extractRunEventSeq reads the marker data line", () => {
  assert.equal(extractRunEventSeq('data: {"seq":1}'), 1);
  assert.equal(extractRunEventSeq('data: {"seq":427}'), 427);
  // Trailing whitespace/newline from line splitting is tolerated.
  assert.equal(extractRunEventSeq('data: {"seq":7}\r'), 7);
});

test("extractRunEventSeq ignores everything that is not the marker", () => {
  // The SSE event-name line of the marker itself.
  assert.equal(extractRunEventSeq("event: run-event"), null);
  // Heartbeat comments.
  assert.equal(extractRunEventSeq(": ping"), null);
  // Real payload frames — including ones that carry their own `seq` field.
  assert.equal(
    extractRunEventSeq('data: {"type":"text-delta","payload":{"text":"hi"}}'),
    null,
  );
  assert.equal(
    extractRunEventSeq('data: {"seq":3,"type":"text-delta"}'),
    null,
  );
  // Terminator + junk.
  assert.equal(extractRunEventSeq("data: [DONE]"), null);
  assert.equal(extractRunEventSeq('data: {"seq":'), null);
  assert.equal(extractRunEventSeq(""), null);
});

// --- steered messages --------------------------------------------------------

const steerReadLine = `data: ${JSON.stringify({
  type: "data-user-message",
  data: { id: "sig-1", type: "user", tagName: "user", contents: "change of plan", createdAt: "2026-11-14T03:00:00.000Z" },
  transient: true,
})}\n`;

test("a steered message the agent read is parsed with its id, words and time", () => {
  assert.deepEqual(extractSteerEvents(steerReadLine), [
    { kind: "read", id: "sig-1", text: "change of plan", createdAt: "2026-11-14T03:00:00.000Z" },
  ]);
});

test("steers the run gave back are parsed as one event naming them", () => {
  const line = `data: ${JSON.stringify({ type: "data-steer-withdrawn", data: { ids: ["sig-1", 7, "", "sig-2"] } })}\n`;
  assert.deepEqual(extractSteerEvents(line), [{ kind: "withdrawn", ids: ["sig-1", "sig-2"] }]);
});

test("a steer frame is never read as the agent's own text", () => {
  // The frame carries the sender's words; folding them into the reply would
  // show them twice, once as the agent.
  assert.equal(extractMastraTextDelta(steerReadLine), "");
});

test("ordinary frames, and a mention of the frame's name inside text, are not steer events", () => {
  const text = `data: ${JSON.stringify({ type: "text-delta", payload: { text: 'the "data-user-message" frame' } })}\n`;
  assert.deepEqual(extractSteerEvents(text), []);
  assert.deepEqual(extractSteerEvents('data: {"seq":4}\n'), []);
  assert.deepEqual(extractSteerEvents(`data: ${JSON.stringify({ type: "data-user-message", data: {} })}\n`), []);
});
