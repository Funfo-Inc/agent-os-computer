import assert from "node:assert/strict";
import { test } from "node:test";
import { optimisticMessageBase } from "../../../components/discussion/optimistic-send";

import {
  acceptsAnchor,
  applyLiveEvents,
  applyLiveEventsToThread,
  GroupEventSequencer,
  LATEST_CURSOR_PROBE,
  newestLoadedSeq,
  parseGroupEvent,
  pendingWithoutCards,
  type GroupEvent,
  type GroupEventsPage,
  type LiveData,
} from "./events";

type Message = { id: string; parent_id: string | null; created_at: string; seq?: number | null; body: string; agent?: string | null };
type Pending = { runId: string; agentId: string | null; status: string; progress?: string | null; threadRootId: string | null };

const ctx = {
  toMessage: (payload: Record<string, unknown>, existing: Message | undefined): Message => ({
    ...(existing ?? {}),
    id: String(payload.id),
    parent_id: (payload.parent_id as string | null) ?? null,
    created_at: String(payload.created_at),
    seq: payload.seq as number,
    body: String(payload.body ?? ""),
  }),
};

function message(id: string, seq: number | null, extra: Partial<Message> = {}): Message {
  return { id, parent_id: null, created_at: `2026-10-22T00:00:0${id.slice(-1)}Z`, seq, body: id, ...extra };
}

function event(seq: number, type: GroupEvent["type"], payload: Record<string, unknown>): GroupEvent {
  return { seq, type, message_id: typeof payload.id === "string" ? payload.id : null, turn_id: null, payload };
}

function data(messages: Message[], pending: Pending[] = []): LiveData<Message, Pending> {
  return { pages: [{ messages, pending }], pageParams: [null] };
}

function sending(clientId: string, parentId?: string): Message {
  return optimisticMessageBase({ clientId, parentId, body: "same text", callerUserId: "u1" });
}

test("a live confirmation replaces the sending message before the POST returns", () => {
  const optimistic = sending("m2");
  const saved = message("m2", 2, { body: "same text" });
  const start = data([message("m1", 1), optimistic]);
  const confirmation = event(2, "message.created", saved);
  const next = applyLiveEvents(start, [confirmation], ctx);
  assert.deepEqual(next?.pages[0].messages?.map((m) => m.id), ["m1", "m2"]);
  assert.equal(start.pages[0].messages?.[1], optimistic, "the previous cache stays immutable");
  assert.equal(applyLiveEvents(next, [confirmation], ctx), next, "replayed confirmation is a no-op");
});

test("live confirmation only removes its own provisional row, even with identical sends", () => {
  const first = sending("m2");
  const second = sending("m3");
  const start = data([message("m1", 1, { body: "same text" }), first, second]);
  const next = applyLiveEvents(start, [event(2, "message.created", message("m2", 2, { body: "same text" }))], ctx);
  assert.deepEqual(next?.pages[0].messages?.map((m) => m.id), ["m1", "m2", second.id]);
});

test("a confirmation removes its provisional row across pages without reverting a newer saved row", () => {
  const saved = message("m2", 4, { body: "edited" });
  const start = { pages: [{ messages: [sending("m2")] }, { messages: [saved] }], pageParams: [null, "older"] };
  const next = applyLiveEvents(start, [event(2, "message.created", message("m2", 2))], ctx);
  assert.deepEqual(next?.pages.flatMap((page) => page.messages ?? []), [saved]);
  assert.deepEqual(next?.pageParams, start.pageParams);
});

test("a POST confirmation received first is not duplicated by the live event", () => {
  const saved = message("m2", 2);
  const start = data([saved]);
  assert.equal(applyLiveEvents(start, [event(2, "message.created", saved)], ctx), start);
});

test("thread replies reconcile the sending row before the POST returns", () => {
  const other = sending("r2", "m1");
  const start = { messages: [message("m1", 1), sending("r1", "m1"), other], root_id: "m1", last_read_at: null };
  const saved = message("r1", 2, { parent_id: "m1", body: "same text" });
  const next = applyLiveEventsToThread(start, [event(2, "message.created", saved)], ctx);
  assert.deepEqual(next?.messages.map((m) => m.id), ["m1", "r1", other.id]);
  assert.equal(applyLiveEventsToThread(next, [event(2, "message.created", saved)], ctx), next);
});

test("project and ticket comment caches reconcile provisional rows too", () => {
  const start = { pages: [{ comments: [sending("m2")] }], pageParams: [null] };
  const saved = message("m2", 2);
  const next = applyLiveEvents(start, [event(2, "message.created", saved)], { ...ctx, listKey: "comments" });
  assert.deepEqual(next?.pages[0].comments?.map((m) => m.id), ["m2"]);
});

test("a live card frame rewrites its message in place and keeps what the cache knew", () => {
  const start = data([message("m1", 3, { agent: "ada" })]);
  const next = applyLiveEvents(start, [
    event(4, "message.updated", { id: "m1", parent_id: null, created_at: "2026-10-22T00:00:01Z", seq: 4, body: "frame" }),
  ], ctx);
  assert.equal(next?.pages[0].messages?.[0].body, "frame");
  assert.equal(next?.pages[0].messages?.[0].agent, "ada", "joined fields survive a frame");
});

test("an event the cache already reflects changes nothing", () => {
  const start = data([message("m1", 5)]);
  const next = applyLiveEvents(start, [
    event(4, "message.updated", { id: "m1", created_at: "2026-10-22T00:00:01Z", seq: 4, body: "older" }),
  ], ctx);
  assert.equal(next, start, "same object, so React Query sees no change");
});

test("a new message lands on the newest page in time order; a deleted root takes its replies", () => {
  const start = data([message("m1", 1), message("m3", 3)]);
  const created = applyLiveEvents(start, [
    event(4, "message.created", { id: "m2", parent_id: null, created_at: "2026-10-22T00:00:02Z", seq: 4, body: "m2" }),
    event(5, "message.created", { id: "r1", parent_id: "m1", created_at: "2026-10-22T00:00:04Z", seq: 5, body: "r1" }),
  ], ctx);
  assert.deepEqual(created?.pages[0].messages?.map((m) => m.id), ["m1", "m2", "m3", "r1"]);
  const deleted = applyLiveEvents(created, [event(6, "message.deleted", { id: "m1" })], ctx);
  assert.deepEqual(deleted?.pages[0].messages?.map((m) => m.id), ["m2", "m3"]);
});

test("turn status drives the waiting row until the turn ends", () => {
  const start = data([message("m1", 1)]);
  const queued = applyLiveEvents(start, [
    event(2, "turn.status", { id: "t1", status: "ready", agent_id: "a1", trigger_message_id: "m1" }),
  ], ctx);
  assert.deepEqual(queued?.pages[0].pending, [
    { runId: "t1", agentId: "a1", status: "queued", progress: null, threadRootId: null },
  ]);
  const working = applyLiveEvents(queued, [event(3, "turn.status", { id: "t1", status: "working", agent_id: "a1" })], ctx);
  assert.equal(working?.pages[0].pending?.[0].status, "running");
  const done = applyLiveEvents(working, [event(4, "turn.status", { id: "t1", status: "done" })], ctx);
  assert.deepEqual(done?.pages[0].pending, []);
});

test("a thread panel takes only its own root and replies", () => {
  const thread = { messages: [message("m1", 1)], root_id: "m1", last_read_at: null };
  const next = applyLiveEventsToThread(thread, [
    event(2, "message.created", { id: "r1", parent_id: "m1", created_at: "2026-10-22T00:00:02Z", seq: 2 }),
    event(3, "message.created", { id: "x1", parent_id: null, created_at: "2026-10-22T00:00:03Z", seq: 3 }),
  ], ctx);
  assert.deepEqual(next?.messages.map((m) => m.id), ["m1", "r1"]);
});

test("events parse leniently but refuse what they can't order", () => {
  assert.equal(parseGroupEvent({ seq: "7", type: "message.created", payload: { id: "m" } })?.seq, 7);
  assert.equal(parseGroupEvent({ seq: 0, type: "message.created" }), null);
  assert.equal(parseGroupEvent({ seq: 3, type: "reaction.changed" }), null);
  assert.equal(newestLoadedSeq([{ seq: null }, { seq: 4 }, { seq: 2 }]), 4);
  assert.equal(newestLoadedSeq([{}]), null);
});

function sequencer(pages: (after: number) => GroupEventsPage) {
  const applied: number[] = [];
  const fetched: number[] = [];
  let resets = 0;
  const seq = new GroupEventSequencer({
    fetchAfter: async (after) => {
      fetched.push(after);
      return pages(after);
    },
    apply: (events) => applied.push(...events.map((e) => e.seq)),
    reset: () => {
      resets += 1;
    },
  });
  return { seq, applied, fetched, resets: () => resets };
}

const ev = (seq: number): GroupEvent => event(seq, "message.updated", { id: `m${seq}`, created_at: "2026-10-22T00:00:00Z", seq });
const page = (events: number[], last: number, extra: Partial<GroupEventsPage> = {}): GroupEventsPage => ({
  events: events.map(ev),
  last_seq: last,
  has_more: false,
  reset: false,
  ...extra,
});

test("the sequencer applies in order and fetches the gap it sees", async () => {
  const s = sequencer((after) => (after === 5 ? page([6, 7], 8) : page([], 8)));
  await s.seq.start(5);
  assert.deepEqual(s.applied, [6, 7]);
  s.seq.receive(ev(8));
  assert.deepEqual(s.applied, [6, 7, 8], "the next number applies at once");
  s.seq.receive(ev(8));
  assert.deepEqual(s.applied, [6, 7, 8], "a repeat is dropped");
});

test("a skipped number holds later events until the catch-up fills it", async () => {
  let log = [11];
  const s = sequencer((after) => page(log.filter((n) => n > after), 12));
  await s.seq.start(10);
  assert.deepEqual(s.applied, [11]);
  log = [11, 12, 13];
  s.seq.receive(ev(13));
  await s.seq.catchUp();
  assert.deepEqual(s.applied, [11, 12, 13], "12 came from the log, 13 from the topic, in order");
});

test("live events during start wait for the cursor", async () => {
  const s = sequencer((after) => (after === LATEST_CURSOR_PROBE ? page([], 20) : page([], 21)));
  const started = s.seq.start(null);
  s.seq.receive(ev(21));
  await started;
  assert.equal(s.resets(), 1, "no loaded seq: reload once so the gap since the page load is covered");
  assert.deepEqual(s.applied, [21]);
  assert.equal(s.seq.cursor, 21);
});

test("a pruned log resets the group and resumes from its end", async () => {
  const s = sequencer(() => page([], 90, { reset: true }));
  await s.seq.start(3);
  assert.equal(s.resets(), 1);
  assert.equal(s.seq.cursor, 90);
});

test("a long gap pages through has_more", async () => {
  const s = sequencer((after) =>
    after === 0 ? page([1, 2], 4, { has_more: true }) : after === 2 ? page([3, 4], 4) : page([], 4),
  );
  await s.seq.start(0);
  assert.deepEqual(s.applied, [1, 2, 3, 4]);
});

test("a hole the log never fills ends in a reload, not a stuck stream", async () => {
  const s = sequencer(() => page([], 5));
  await s.seq.start(5);
  s.seq.receive(ev(9));
  await new Promise((resolve) => setTimeout(resolve, 0));
  await s.seq.catchUp();
  assert.equal(s.resets(), 1);
  assert.equal(s.seq.cursor, 9);
  s.seq.receive(ev(10));
  assert.deepEqual(s.applied, [10]);
});

test("a project dock takes only its own anchor's events from the shared stream, into `comments`", () => {
  const start = { pages: [{ comments: [message("c1", 3)], pending: [] as Pending[] }], pageParams: [null] };
  const mine = { anchor_kind: "table", anchor_ref: "tbl-1" };
  const other = { anchor_kind: "page", anchor_ref: "intro" };
  const next = applyLiveEvents(start, [
    event(4, "message.created", { ...mine, id: "c2", parent_id: null, created_at: "2026-10-22T00:00:04Z", seq: 4 }),
    event(5, "message.created", { ...other, id: "x1", parent_id: null, created_at: "2026-10-22T00:00:05Z", seq: 5 }),
    event(6, "turn.status", { ...other, id: "t-other", status: "ready", agent_id: "a1" }),
    event(7, "turn.status", { ...mine, id: "t-mine", status: "ready", agent_id: "a1", trigger_message_id: "c2" }),
  ], { ...ctx, listKey: "comments", accepts: acceptsAnchor("table", "tbl-1") });
  assert.deepEqual(next?.pages[0].comments?.map((m) => m.id), ["c1", "c2"]);
  assert.deepEqual(next?.pages[0].pending?.map((row) => row.runId), ["t-mine"]);
  assert.equal((next?.pages[0] as { messages?: unknown }).messages, undefined, "rows stay under the page's own key");
});

test("a turn's waiting row goes once its card is in the conversation", () => {
  const pending = [
    { runId: "t1", agentId: "a1", status: "running", threadRootId: null },
    { runId: "t2", agentId: "a2", status: "waiting", threadRootId: null },
  ];
  assert.deepEqual(pendingWithoutCards(pending, [{ turn_id: "t1" }, { turn_id: null }]).map((row) => row.runId), ["t2"]);
  assert.equal(pendingWithoutCards(pending, [{}]), pending, "nothing carded: the same rows");
});
