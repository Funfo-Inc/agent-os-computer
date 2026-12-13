import assert from "node:assert/strict";
import { test } from "node:test";

import {
  readRunEventPages,
  runEventPageQuery,
  type RunEventPageResponse,
  type RuntimeRunEvent,
} from "./run-event-pages";

/** An agent computer holding `total` events that answers `perPage` at a time. */
function pagedComputer(total: number, perPage: number) {
  const queries: string[] = [];
  const fetchPage = async (query: string): Promise<RunEventPageResponse> => {
    queries.push(query);
    const after = Number(new URLSearchParams(query).get("after"));
    const events = Array.from({ length: Math.min(perPage, total - after) }, (_, index) => ({
      seq: after + index + 1,
      payload: `event ${after + index + 1}`,
    }));
    const lastSeq = after + events.length;
    return { ok: true, body: { run: { status: "running" }, events, lastSeq, hasMore: lastSeq < total } };
  };
  return { fetchPage, queries };
}

async function collect(
  input: Omit<Parameters<typeof readRunEventPages>[0], "onPage">,
): Promise<{ seqs: unknown[]; pages: number; read: Awaited<ReturnType<typeof readRunEventPages>> }> {
  const seqs: unknown[] = [];
  let pages = 0;
  const read = await readRunEventPages({
    ...input,
    onPage: (events: RuntimeRunEvent[]) => {
      pages += 1;
      seqs.push(...events.map((event) => event.seq));
    },
  });
  return { seqs, pages, read };
}

test("the query carries the cursor, and the frame types when there are any", () => {
  assert.equal(runEventPageQuery(0), "after=0");
  assert.equal(runEventPageQuery(42, []), "after=42");
  assert.equal(runEventPageQuery(7, ["text-start", "text-delta"]), "after=7&types=text-start%2Ctext-delta");
});

test("every page is followed from the cursor the one before returned", async () => {
  const computer = pagedComputer(10, 4);

  const { seqs, pages, read } = await collect({ fetchPage: computer.fetchPage, types: ["error"] });

  assert.deepEqual(seqs, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.equal(pages, 3);
  assert.deepEqual(computer.queries, ["after=0&types=error", "after=4&types=error", "after=8&types=error"]);
  assert.deepEqual(read, { ok: true, runStatus: "running", complete: true });
});

test("an agent computer that does not page answers once, with everything", async () => {
  // Before 0.271.0: the whole log, no `hasMore`.
  let calls = 0;
  const { seqs, read } = await collect({
    fetchPage: async () => {
      calls += 1;
      return { ok: true, body: { run: { status: "succeeded" }, events: [{ seq: 1 }, { seq: 2 }], lastSeq: 2 } };
    },
  });

  assert.equal(calls, 1);
  assert.deepEqual(seqs, [1, 2]);
  assert.deepEqual(read, { ok: true, runStatus: "succeeded", complete: true });
});

test("a cursor that does not move ends the read instead of asking forever", async () => {
  let calls = 0;
  const { read } = await collect({
    fetchPage: async () => {
      calls += 1;
      return { ok: true, body: { events: [], lastSeq: 0, hasMore: true } };
    },
  });

  assert.equal(calls, 1);
  assert.deepEqual(read, { ok: true, runStatus: null, complete: true });
});

test("a page with nothing in it is not handed on, and the read goes on past it", async () => {
  // A frame filter can leave a whole page empty while the cursor still moves.
  const bodies = [
    { events: [], lastSeq: 5, hasMore: true },
    { events: [{ seq: 9 }], lastSeq: 9, hasMore: false },
  ];
  const { seqs, pages } = await collect({ fetchPage: async () => ({ ok: true, body: bodies.shift()! }) });

  assert.deepEqual(seqs, [9]);
  assert.equal(pages, 1);
});

test("a first page that fails is the read failing", async () => {
  const { seqs, read } = await collect({
    fetchPage: async () => ({ ok: false, status: 503, text: "asleep" }),
  });

  assert.deepEqual(seqs, []);
  assert.deepEqual(read, { ok: false, status: 503, text: "asleep" });
});

test("a later page that fails keeps what came before and says the read is incomplete", async () => {
  const computer = pagedComputer(10, 4);
  let calls = 0;
  const { seqs, read } = await collect({
    fetchPage: async (query) => {
      calls += 1;
      return calls === 2 ? { ok: false, status: 502, text: "gone" } : computer.fetchPage(query);
    },
  });

  assert.deepEqual(seqs, [1, 2, 3, 4]);
  assert.deepEqual(read, { ok: true, runStatus: "running", complete: false });
});

test("a log longer than the page limit is read that far and reported incomplete", async () => {
  const computer = pagedComputer(100, 1);

  const { seqs, read } = await collect({ fetchPage: computer.fetchPage, maxPages: 3 });

  assert.deepEqual(seqs, [1, 2, 3]);
  assert.deepEqual(read, { ok: true, runStatus: "running", complete: false });
});

test("an answer that is not what was expected reads as an empty last page", async () => {
  const { seqs, read } = await collect({ fetchPage: async () => ({ ok: true, body: null }) });
  assert.deepEqual(seqs, []);
  assert.deepEqual(read, { ok: true, runStatus: null, complete: true });
});
