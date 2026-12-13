import assert from "node:assert/strict";
import { mkdtemp, mkdir, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { EVENT_LOG_READ_BYTES, listAllRunEvents, listRunEvents } from "./background-runs-store.js";
import { frameTypesOfPayload, normalizeEventPayload } from "./background-runs-util.js";
import type { RuntimeState } from "./agents.js";

/**
 * Reading a run's event log with a frame filter.
 *
 * The log is the only record of what an agent did during a background run, and
 * a progress view renders a tiny slice of it: tool names and the text the agent
 * wrote. The rest — `tool-result` payloads, `step-start` request bodies — is
 * where nearly all the bytes are (a real run measured 2.6 MB), so a reader that
 * cannot narrow the read pays for all of it on every poll.
 */

async function stateWithLog(
  runId: string,
  events: { seq: number; frame?: Record<string, unknown>; raw?: string }[],
): Promise<RuntimeState> {
  const root = await mkdtemp(join(tmpdir(), "run-events-"));
  const state = { env: { root } } as unknown as RuntimeState;
  await mkdir(join(root, "data", "background-run-events"), { recursive: true });
  const lines = events.map((event) =>
    JSON.stringify({
      seq: event.seq,
      type: "chunk",
      payload: normalizeEventPayload(
        event.raw ?? `data: ${JSON.stringify(event.frame ?? {})}`,
        event.seq,
      ),
      createdAt: new Date(0).toISOString(),
    }),
  );
  await writeFile(
    join(root, "data", "background-run-events", `${runId}.ndjson`),
    `${lines.join("\n")}\n`,
    "utf8",
  );
  return state;
}

const RUN = "run-1";
const LOG = [
  { seq: 1, frame: { type: "step-start", payload: { request: { body: "x".repeat(4000) } } } },
  { seq: 2, frame: { type: "tool-call", payload: { toolCallId: "c1", toolName: "project_list" } } },
  { seq: 3, frame: { type: "tool-result", payload: { result: { rows: "y".repeat(4000) } } } },
  { seq: 4, frame: { type: "text-start", payload: { id: "m1" } } },
  { seq: 5, frame: { type: "text-delta", payload: { id: "m1", text: "done" } } },
  { seq: 6, frame: { type: "text-end", payload: { id: "m1" } } },
];
const PROGRESS_FRAMES = new Set(["tool-call", "text-start", "text-delta", "text-end"]);

test("frameTypesOfPayload reads frame types and skips the seq marker", () => {
  const payload = normalizeEventPayload(`data: ${JSON.stringify({ type: "tool-call" })}`, 7);
  assert.deepEqual(frameTypesOfPayload(payload), ["tool-call"]);
});

test("frameTypesOfPayload tolerates an unreadable frame", () => {
  assert.deepEqual(frameTypesOfPayload("data: {not json\n\n"), []);
  assert.deepEqual(frameTypesOfPayload(""), []);
});

test("without a filter, every event after the cursor is returned", async () => {
  const state = await stateWithLog(RUN, LOG);
  const { events, lastSeq } = await listRunEvents(state, RUN, 0);
  assert.equal(events.length, 6);
  assert.equal(lastSeq, 6);
});

test("a filter returns only the frames asked for", async () => {
  const state = await stateWithLog(RUN, LOG);
  const { events } = await listRunEvents(state, RUN, 0, PROGRESS_FRAMES);
  assert.deepEqual(
    events.map((event) => event.seq),
    [2, 4, 5, 6],
    "step-start and tool-result are dropped",
  );
});

test("filtering is where the bytes go", async () => {
  const state = await stateWithLog(RUN, LOG);
  const all = await listRunEvents(state, RUN, 0);
  const filtered = await listRunEvents(state, RUN, 0, PROGRESS_FRAMES);
  const size = (events: { payload: string }[]) =>
    events.reduce((sum, event) => sum + event.payload.length, 0);
  assert.ok(
    size(filtered.events) * 4 < size(all.events),
    `filtered read should be far smaller (was ${size(filtered.events)} vs ${size(all.events)})`,
  );
});

/**
 * The subtle one. `lastSeq` is the highest seq SCANNED, not returned — so a
 * caller can advance past a page that filtered away to nothing. Reporting the
 * highest RETURNED seq would strand the cursor and re-read the same skipped
 * events on every poll, forever.
 */
test("the cursor advances past events the filter dropped", async () => {
  const state = await stateWithLog(RUN, [
    { seq: 1, frame: { type: "tool-call", payload: { toolName: "t" } } },
    { seq: 2, frame: { type: "tool-result", payload: {} } },
    { seq: 3, frame: { type: "step-start", payload: {} } },
  ]);
  const { events, lastSeq } = await listRunEvents(state, RUN, 1, PROGRESS_FRAMES);
  assert.deepEqual(events, [], "nothing after seq 1 is a progress frame");
  assert.equal(lastSeq, 3, "but the cursor still moved past what was scanned");
});

test("an empty log leaves the cursor where it was", async () => {
  const state = await stateWithLog(RUN, []);
  const { events, lastSeq } = await listRunEvents(state, RUN, 9, PROGRESS_FRAMES);
  assert.deepEqual(events, []);
  assert.equal(lastSeq, 9);
});

test("the cursor is exclusive", async () => {
  const state = await stateWithLog(RUN, LOG);
  const { events } = await listRunEvents(state, RUN, 2);
  assert.deepEqual(
    events.map((event) => event.seq),
    [3, 4, 5, 6],
  );
});

test("a partial trailing write does not fail the read", async () => {
  const state = await stateWithLog(RUN, LOG);
  const root = (state as unknown as { env: { root: string } }).env.root;
  const path = join(root, "data", "background-run-events", `${RUN}.ndjson`);
  await writeFile(path, `${'{"seq":7,"type":"chunk"'}\n`, { flag: "a" });
  const { events } = await listRunEvents(state, RUN, 0);
  assert.equal(events.length, 6, "the good lines still come back");
});

/**
 * Reading a log far larger than one read.
 *
 * On one agent computer (2026-11-12) a run's log was 460 MB: every `step-start` held the
 * 41 MB request the step sent. Both readers took the file in one piece, and
 * asking for that log took the agent computer down. The file is now read a
 * piece at a time, and a line written before `step-start` requests were
 * trimmed is trimmed on the way out.
 */
test("a log many reads long comes back whole, across piece and character boundaries", async () => {
  // Three-byte characters, so a read of a size not divisible by three ends inside one.
  const body = "領収書".repeat(20_000);
  const frames = Array.from({ length: 40 }, (_, index) => ({
    seq: index + 1,
    frame: { type: "text-delta", payload: { id: "m1", text: `${index}:${body}` } },
  }));
  const state = await stateWithLog(RUN, frames);
  const root = (state as unknown as { env: { root: string } }).env.root;
  const { size } = await stat(join(root, "data", "background-run-events", `${RUN}.ndjson`));
  assert.ok(size > EVENT_LOG_READ_BYTES * 5, `the log is ${size} bytes, several reads long`);

  const { events, lastSeq } = await listRunEvents(state, RUN, 0);

  assert.equal(events.length, 40);
  assert.equal(lastSeq, 40);
  for (const [index, event] of events.entries()) {
    assert.ok(event.payload.includes(`"text":"${index}:${body}"`), `event ${index + 1} is intact`);
  }
});

test("a line longer than one read is still one event", async () => {
  const big = "row 12: 請求書 no. 84, paid. ".repeat(Math.ceil((EVENT_LOG_READ_BYTES * 2 + 123) / 26));
  const state = await stateWithLog(RUN, [
    { seq: 1, frame: { type: "tool-call", payload: { toolName: "read" } } },
    { seq: 2, frame: { type: "tool-result", payload: { result: { rows: big } } } },
    { seq: 3, frame: { type: "text-delta", payload: { id: "m1", text: "after" } } },
  ]);

  const { events } = await listRunEvents(state, RUN, 0);

  assert.deepEqual(events.map((event) => event.seq), [1, 2, 3]);
  // A tool result's text is evidence: however long, it comes back as written.
  assert.ok(events[1]!.payload.includes(JSON.stringify(big).slice(1, -1)));
});

test("a step-start written with its request comes back without it", async () => {
  const request = { body: { input: [{ type: "input_image", image_url: "A".repeat(400_000) }] } };
  const state = await stateWithLog(RUN, [
    { seq: 1, frame: { type: "step-start", runId: "r", from: "AGENT", payload: { request, messageId: "m1" } } },
    { seq: 2, frame: { type: "text-delta", payload: { id: "m1", text: "hello" } } },
  ]);

  const { events } = await listRunEvents(state, RUN, 0);

  assert.equal(events.length, 2);
  const stepStart = events[0]!;
  assert.ok(stepStart.payload.length < 1000, `still ${stepStart.payload.length} characters`);
  assert.ok(stepStart.payload.startsWith('event: run-event\ndata: {"seq":1}\n\ndata: {'));
  assert.ok(stepStart.payload.endsWith("\n\n"));
  assert.deepEqual(frameTypesOfPayload(stepStart.payload), ["step-start"]);
  assert.ok(stepStart.payload.includes('"messageId":"m1"'), "what the frame alone carries is kept");
  assert.ok(stepStart.payload.includes("funfoTrimmed"));
});

/** `bytes` of file content as base64, not all one character. */
function base64Of(bytes: number): string {
  const buffer = Buffer.alloc(bytes);
  for (let index = 0; index < bytes; index += 1) buffer[index] = (index * 31 + 7) % 251;
  return buffer.toString("base64");
}

/** A picture a tool read, as a log written before 0.271.0 holds it: the bytes twice. */
function pictureResultFrame(id: number, bytes: number): Record<string, unknown> {
  const data = base64Of(bytes);
  const header = `pages/page-${id}.png (${bytes} bytes, image/png)`;
  return {
    type: "tool-result",
    payload: {
      toolCallId: `call_${id}`,
      toolName: "mastra_workspace_read_file",
      result: { __workspaceMedia: true, text: header, mediaType: "image/png", data },
      providerMetadata: {
        mastra: { modelOutput: { type: "content", value: [{ type: "text", text: header }, { type: "media", data }] } },
      },
    },
  };
}

test("a tool result written with a picture in it comes back without the bytes", async () => {
  const state = await stateWithLog(
    RUN,
    Array.from({ length: 6 }, (_, index) => ({ seq: index + 1, frame: pictureResultFrame(index + 1, 400_000) })),
  );
  const onDisk = (await stat(join(state.env.root, "data", "background-run-events", `${RUN}.ndjson`))).size;

  const { events, hasMore } = await listRunEvents(state, RUN, 0);

  assert.ok(onDisk > 6_000_000, `the log is ${onDisk} bytes`);
  const answered = events.reduce((sum, event) => sum + event.payload.length, 0);
  assert.ok(answered < 6000, `the answer is ${answered} characters`);
  assert.equal(hasMore, false);
  assert.deepEqual(events.map((event) => event.seq), [1, 2, 3, 4, 5, 6]);
  for (const [index, event] of events.entries()) {
    assert.deepEqual(frameTypesOfPayload(event.payload), ["tool-result"]);
    assert.ok(event.payload.includes(`pages/page-${index + 1}.png (400000 bytes, image/png)`), "the file is still named");
    assert.ok(event.payload.includes(`call_${index + 1}`));
    assert.ok(event.payload.includes("[file contents not shown: 391 KB]"));
  }
});

/** Twenty text results of about 100,000 characters each: nothing to trim, so only paging bounds them. */
function longTextLog() {
  return Array.from({ length: 20 }, (_, index) => ({
    seq: index + 1,
    frame: {
      type: index % 5 === 4 ? "text-delta" : "tool-result",
      payload: { id: `e${index + 1}`, text: `event ${index + 1}: ${"some words here. ".repeat(6000)}` },
    },
  }));
}

test("an answer stops at its size limit and says there is more", async () => {
  const state = await stateWithLog(RUN, longTextLog());

  const page = await listRunEvents(state, RUN, 0, undefined, 250_000);

  // Three events of about 102,000 characters pass 250,000; the rest wait.
  assert.deepEqual(page.events.map((event) => event.seq), [1, 2, 3]);
  assert.equal(page.lastSeq, 3);
  assert.equal(page.hasMore, true);
});

test("following lastSeq page by page returns every event once, in order", async () => {
  const state = await stateWithLog(RUN, longTextLog());
  const seqs: number[] = [];
  let after = 0;
  let pages = 0;
  for (;;) {
    const page = await listRunEvents(state, RUN, after, undefined, 250_000);
    pages += 1;
    const chars = page.events.reduce((sum, event) => sum + event.payload.length, 0);
    assert.ok(chars < 250_000 + 110_000, `page ${pages} holds ${chars} characters`);
    seqs.push(...page.events.map((event) => event.seq));
    if (!page.hasMore) break;
    assert.ok(page.lastSeq > after, "the cursor always moves");
    after = page.lastSeq;
  }

  assert.deepEqual(seqs, Array.from({ length: 20 }, (_, index) => index + 1));
  assert.equal(pages, 7);
});

test("the last page says there is no more, and one event larger than the limit still comes back", async () => {
  const state = await stateWithLog(RUN, longTextLog());

  const tail = await listRunEvents(state, RUN, 18, undefined, 250_000);
  assert.deepEqual(tail.events.map((event) => event.seq), [19, 20]);
  assert.equal(tail.hasMore, false);

  const tiny = await listRunEvents(state, RUN, 0, undefined, 10);
  assert.deepEqual(tiny.events.map((event) => event.seq), [1]);
  assert.equal(tiny.hasMore, true);

  const exact = await listRunEvents(state, RUN, 19, undefined, 10);
  assert.deepEqual(exact.events.map((event) => event.seq), [20]);
  assert.equal(exact.hasMore, false, "nothing follows the last event");
});

test("a frame filter pages too, and only what is returned counts toward the limit", async () => {
  const state = await stateWithLog(RUN, longTextLog());
  const seqs: number[] = [];
  let after = 0;
  for (;;) {
    const page = await listRunEvents(state, RUN, after, new Set(["text-delta"]), 150_000);
    seqs.push(...page.events.map((event) => event.seq));
    if (!page.hasMore) break;
    after = page.lastSeq;
  }
  assert.deepEqual(seqs, [5, 10, 15, 20]);
});

test("a reader inside the runtime gets the whole log across pages", async () => {
  const state = await stateWithLog(RUN, longTextLog());
  const events = await listAllRunEvents(state, RUN, 0, undefined, 250_000);
  assert.deepEqual(events.map((event) => event.seq), Array.from({ length: 20 }, (_, index) => index + 1));
});

test("an approval still comes back whole from a log of pictures, with or without a filter", async () => {
  // What the app's approval recovery reads: the request, its tool and its arguments.
  const approval = {
    type: "tool-call-approval",
    runId: "mastra-run-1",
    payload: { toolCallId: "call_send", toolName: "lark_send_message", args: { chat: "oc_1", text: "領収書を登録しました" } },
  };
  const state = await stateWithLog(RUN, [
    { seq: 1, frame: pictureResultFrame(1, 400_000) },
    { seq: 2, frame: pictureResultFrame(2, 400_000) },
    { seq: 3, frame: approval },
    { seq: 4, frame: pictureResultFrame(3, 400_000) },
  ]);

  const whole = await listRunEvents(state, RUN, 0);
  const filtered = await listRunEvents(state, RUN, 0, new Set(["tool-call-approval", "tool-call-suspended"]));
  // A page limit smaller than any event: the approval is on a page of its own and is not skipped.
  const paged = await listAllRunEvents(state, RUN, 0, undefined, 10);

  const frameOf = (payload: string) => JSON.parse(payload.split("\n").find((line) => line.startsWith('data: {"type"'))!.slice(6));
  assert.deepEqual(frameOf(whole.events[2]!.payload), approval);
  assert.deepEqual(filtered.events.map((event) => event.seq), [3]);
  assert.deepEqual(frameOf(filtered.events[0]!.payload), approval);
  assert.equal(filtered.lastSeq, 4, "the cursor moves past the events the filter left out");
  assert.deepEqual(paged.map((event) => event.seq), [1, 2, 3, 4]);
  assert.deepEqual(frameOf(paged[2]!.payload), approval);
});
