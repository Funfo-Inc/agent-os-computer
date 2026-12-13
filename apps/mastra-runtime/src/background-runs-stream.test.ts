import assert from "node:assert/strict";
import { appendFile, mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { EVENT_LOG_READ_BYTES, LineAssembler, createRunStreamBody } from "./background-runs-store.js";
import { normalizeEventPayload } from "./background-runs-util.js";
import type { RuntimeState } from "./agents.js";

/**
 * The durable-stream tail against a log that is still being appended.
 *
 * A shared-thread viewer attaches whenever they open the thread — including
 * while an event append is mid-flight, so the log's last line has no newline
 * yet. That partial line must be completed from the NEXT bytes, never
 * re-read: the old catch-up kept the partial in its buffer AND rewound the
 * byte cursor to before it, so the line's head was consumed twice, the
 * merged line failed to parse, and the event (a tool result, a text chunk,
 * an approval) was silently lost to that viewer. That was the "a tool card
 * randomly shows the wrong state for the person following a shared thread"
 * bug — probabilistic because it needed the attach to land inside a write.
 */

const RUN = "run-1";

function eventLine(seq: number, frame: Record<string, unknown>): string {
  return `${JSON.stringify({
    seq,
    type: "chunk",
    payload: normalizeEventPayload(`data: ${JSON.stringify(frame)}`, seq),
    createdAt: new Date(0).toISOString(),
  })}\n`;
}

async function stateWithEventsFile(initial: string): Promise<{
  state: RuntimeState;
  path: string;
  record: { status: string };
}> {
  const root = await mkdtemp(join(tmpdir(), "run-stream-"));
  await mkdir(join(root, "data", "background-run-events"), { recursive: true });
  const path = join(root, "data", "background-run-events", `${RUN}.ndjson`);
  await writeFile(path, initial, "utf8");
  const record = { runId: RUN, version: 2, status: "running", eventSeq: 0 };
  const state = {
    env: { root },
    runRecords: new Map([[RUN, record]]),
  } as unknown as RuntimeState;
  return { state, path, record };
}

async function drainStream(state: RuntimeState, afterSeq: number): Promise<string> {
  const reader = createRunStreamBody(state, RUN, afterSeq).getReader();
  const decoder = new TextDecoder();
  let out = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    out += decoder.decode(value, { stream: true });
  }
  return out;
}

function seqsOf(streamText: string): number[] {
  const seqs: number[] = [];
  for (const line of streamText.split("\n")) {
    const match = /^data: (\{"seq":\d+\})$/.exec(line.trim());
    if (match) seqs.push((JSON.parse(match[1]!) as { seq: number }).seq);
  }
  return seqs;
}

test("an attach that catches the log mid-append still delivers that event", async () => {
  const line1 = eventLine(1, { type: "tool-call", payload: { toolCallId: "c1", toolName: "t" } });
  const line2 = eventLine(2, {
    type: "tool-result",
    payload: { toolCallId: "c1", result: { ok: true } },
  });
  const line3 = eventLine(3, { type: "status", status: "succeeded" });

  // The viewer attaches while line2's append is half-written.
  const half = line2.slice(0, Math.floor(line2.length / 2));
  const { state, path, record } = await stateWithEventsFile(line1 + half);

  const finishAppend = (async () => {
    await new Promise((resolve) => setTimeout(resolve, 300));
    await appendFile(path, line2.slice(half.length) + line3, "utf8");
    record.status = "succeeded";
  })();
  const out = await drainStream(state, 0);
  await finishAppend;

  assert.deepEqual(seqsOf(out), [1, 2, 3]);
  assert.ok(out.includes('"tool-result"'), "the mid-append event reached the viewer");
});

test("a read boundary inside a multi-byte character does not corrupt the payload", async () => {
  const text = "日本語のテキスト断片";
  const line1 = eventLine(1, { type: "text-delta", payload: { id: "m1", text } });
  const line2 = eventLine(2, { type: "status", status: "succeeded" });

  // Split line1 inside a UTF-8 sequence: cut one byte into a kanji.
  const bytes = Buffer.from(line1, "utf8");
  const kanjiStart = line1.indexOf(text);
  const cut = Buffer.byteLength(line1.slice(0, kanjiStart), "utf8") + 1;
  const { state, path, record } = await stateWithEventsFile("");
  await appendFile(path, bytes.subarray(0, cut));

  const finishAppend = (async () => {
    await new Promise((resolve) => setTimeout(resolve, 300));
    await appendFile(path, bytes.subarray(cut));
    await appendFile(path, line2, "utf8");
    record.status = "succeeded";
  })();
  const out = await drainStream(state, 0);
  await finishAppend;

  assert.deepEqual(seqsOf(out), [1, 2]);
  assert.ok(out.includes(text), "the multi-byte text survived the torn read");
});

test("a terminal run whose final line never completes still closes the stream", async () => {
  const line1 = eventLine(1, { type: "text-delta", payload: { id: "m1", text: "hi" } });
  const partial = eventLine(2, { type: "status", status: "succeeded" }).slice(0, 20);
  const { state, record } = await stateWithEventsFile(line1 + partial);
  record.status = "succeeded";

  const out = await drainStream(state, 0);
  assert.deepEqual(seqsOf(out), [1], "the complete line was delivered, the dead partial dropped");
});

/**
 * A viewer joining a run whose log is far larger than one read.
 *
 * The stream used to read from the start of the file to its end in one buffer
 * on every join, and decode it twice more. On a 460 MB log
 * (2026-11-12) that was over a gigabyte at once, for every tab that reconnected.
 */
test("a backlog many reads long is delivered whole, and a step-start's request is left out", async () => {
  const request = { body: { input: [{ type: "input_image", image_url: "A".repeat(EVENT_LOG_READ_BYTES + 500) }] } };
  let log = "";
  let seq = 0;
  for (let step = 0; step < 3; step += 1) {
    log += eventLine((seq += 1), { type: "step-start", payload: { request, messageId: `m${step}` } });
    log += eventLine((seq += 1), { type: "text-delta", payload: { id: `m${step}`, text: `領収書 ${step}` } });
  }
  const { state, record } = await stateWithEventsFile(log);
  record.status = "succeeded";

  const out = await drainStream(state, 0);

  assert.deepEqual(seqsOf(out), [1, 2, 3, 4, 5, 6]);
  for (let step = 0; step < 3; step += 1) assert.ok(out.includes(`領収書 ${step}`));
  assert.ok(!out.includes("�"), "no character was split at a read boundary");
  assert.ok(out.length < 5000, `the requests were left out (${out.length} characters sent)`);
});

/** Fifty events of about 100,000 characters each: a 5 MB backlog of text nothing trims. */
function longBacklog(): string {
  let log = "";
  for (let seq = 1; seq <= 50; seq += 1) {
    log += eventLine(seq, { type: "text-delta", payload: { id: "m", text: `${seq}: ${"some words here. ".repeat(6000)}` } });
  }
  return log;
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("a reader that is not reading does not get the whole backlog queued for it", async () => {
  const { state, record } = await stateWithEventsFile(longBacklog());
  record.status = "succeeded";
  const queueBytes = 300_000;

  // Attach and take nothing. The old replay read all 5 MB into the stream's queue at once.
  const stream = createRunStreamBody(state, RUN, 0, { queueBytes, stalledReaderMs: 300 });
  await pause(900);

  // What was queued before the reader was let go is all that arrives.
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let out = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    out += decoder.decode(value, { stream: true });
  }
  const seqs = seqsOf(out);
  assert.ok(out.length <= queueBytes + 110_000, `${out.length} characters were queued for a reader taking none`);
  assert.ok(seqs.length >= 1 && seqs.length < 50, `${seqs.length} of 50 events were queued`);
  assert.deepEqual(seqs, Array.from({ length: seqs.length }, (_, index) => index + 1), "in order, none skipped");

  // The browser rejoins from the last event it got and loses nothing.
  const rest = seqsOf(await drainStream(state, seqs.at(-1)!));
  assert.deepEqual([...seqs, ...rest], Array.from({ length: 50 }, (_, index) => index + 1));
});

test("a reader slower than the disk still gets every event, in order", async () => {
  const { state, record } = await stateWithEventsFile(longBacklog());
  record.status = "succeeded";

  const reader = createRunStreamBody(state, RUN, 0, { queueBytes: 300_000 }).getReader();
  const decoder = new TextDecoder();
  let out = "";
  let reads = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    out += decoder.decode(value, { stream: true });
    reads += 1;
    if (reads % 10 === 0) await pause(20);
  }

  assert.deepEqual(seqsOf(out), Array.from({ length: 50 }, (_, index) => index + 1));
});

test("a reader that leaves ends the replay", async () => {
  const { state } = await stateWithEventsFile(longBacklog());
  // The run is still going, so only the reader leaving can end this stream.
  const reader = createRunStreamBody(state, RUN, 0, { queueBytes: 300_000 }).getReader();
  const first = await reader.read();
  assert.equal(first.done, false);

  await reader.cancel();
  // Nothing throws afterwards: the loop saw the reader go and stopped.
  await pause(400);
  assert.equal((await reader.read()).done, true);
});

test("a picture a tool read is left out of the live stream too", async () => {
  const buffer = Buffer.alloc(600_000);
  for (let index = 0; index < buffer.length; index += 1) buffer[index] = (index * 31 + 7) % 251;
  const data = buffer.toString("base64");
  const log =
    eventLine(1, {
      type: "tool-result",
      payload: {
        toolCallId: "call_1",
        toolName: "mastra_workspace_read_file",
        result: { __workspaceMedia: true, text: "pages/p1.png (600000 bytes, image/png)", mediaType: "image/png", data },
        providerMetadata: { mastra: { modelOutput: { type: "content", value: [{ type: "media", data }] } } },
      },
    }) + eventLine(2, { type: "text-delta", payload: { id: "m", text: "read it" } });
  const { state, record } = await stateWithEventsFile(log);
  record.status = "succeeded";

  const out = await drainStream(state, 0);

  assert.ok(log.length > 1_500_000);
  assert.deepEqual(seqsOf(out), [1, 2]);
  assert.ok(out.length < 2000, `${out.length} characters sent`);
  assert.ok(out.includes("pages/p1.png (600000 bytes, image/png)"));
  assert.ok(out.includes("[file contents not shown: 586 KB]"));
});

test("LineAssembler gives back each line once, however it was cut into pieces", () => {
  const text = 'first\r\nsecond line\n\nfourth "領収書"\nunfinished';
  // Every way of cutting the text in two, plus one character at a time.
  const cuts = Array.from({ length: text.length + 1 }, (_, at) => [text.slice(0, at), text.slice(at)]);
  cuts.push(Array.from(text));
  for (const pieces of cuts) {
    const assembler = new LineAssembler();
    const lines = pieces.flatMap((piece) => assembler.push(piece));
    assert.deepEqual(lines, ["first", "second line", "", 'fourth "領収書"'], `cut as ${JSON.stringify(pieces).slice(0, 60)}`);
    assert.equal(assembler.hasPending, true);
    assert.equal(assembler.takePending(), "unfinished");
    assert.equal(assembler.hasPending, false);
  }
});
