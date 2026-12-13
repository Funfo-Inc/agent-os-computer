import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { TaskTicket } from "@/components/shell/types";
import { MAX_OCCURRENCES_PER_TICKET, occurrencesWithin } from "./task-occurrences";

function ticket(overrides: Partial<TaskTicket>): TaskTicket {
  return {
    id: "t1",
    title: "Daily digest",
    status: "in_progress",
    trigger_kind: "schedule",
    cron: null,
    start_at: null,
    comment_count: 0,
    ...overrides,
  } as TaskTicket;
}

const from = new Date("2026-07-29T00:00:00Z");
const to = new Date("2026-08-05T00:00:00Z");

describe("occurrencesWithin", () => {
  it("projects every firing of a daily cron across the horizon, in UTC", () => {
    // The fields are stored as UTC. On a JST machine an unpinned parse would
    // return 05:00Z — the same class of bug that made this task fire twice.
    const hits = occurrencesWithin(ticket({ cron: "0 14 * * *" }), from, to);
    assert.equal(hits.length, 7);
    assert.equal(hits[0]?.toISOString(), "2026-07-29T14:00:00.000Z");
    assert.equal(hits[6]?.toISOString(), "2026-08-04T14:00:00.000Z");
  });

  it("excludes firings outside the window", () => {
    const hits = occurrencesWithin(
      ticket({ cron: "0 14 * * *" }),
      new Date("2026-07-29T15:00:00Z"),
      new Date("2026-07-31T00:00:00Z"),
    );
    assert.deepEqual(
      hits.map((date) => date.toISOString()),
      ["2026-07-30T14:00:00.000Z"],
    );
  });

  it("caps a dense cron instead of iterating forever", () => {
    const hits = occurrencesWithin(ticket({ cron: "* * * * *" }), from, to);
    assert.equal(hits.length, MAX_OCCURRENCES_PER_TICKET);
  });

  it("returns a one-shot start only when it falls inside the window", () => {
    const inside = ticket({ start_at: "2026-07-30T09:00:00Z" });
    const past = ticket({ start_at: "2026-07-28T09:00:00Z" });
    const beyond = ticket({ start_at: "2026-08-20T09:00:00Z" });
    assert.equal(occurrencesWithin(inside, from, to).length, 1);
    assert.equal(occurrencesWithin(past, from, to).length, 0);
    assert.equal(occurrencesWithin(beyond, from, to).length, 0);
  });

  it("has nothing to project for drive-watch or malformed crons", () => {
    assert.deepEqual(
      occurrencesWithin(ticket({ trigger_kind: "drive_watch", cron: "0 14 * * *" }), from, to),
      [],
    );
    assert.deepEqual(occurrencesWithin(ticket({ cron: "nonsense" }), from, to), []);
  });
});
