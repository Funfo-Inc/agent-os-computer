import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  invalidScheduleInput,
  isAgentSchedule,
  nextCronOccurrence,
  parseTaskCron,
  startAtOnReactivation,
} from "./cron";

describe("parseTaskCron", () => {
  it("accepts a standard 5-field expression and rejects everything else", () => {
    assert.equal(parseTaskCron("0 14 * * *"), "0 14 * * *");
    assert.equal(parseTaskCron("  0 14 * * *  "), "0 14 * * *");
    assert.equal(parseTaskCron("0 0 14 * * *"), null);
    assert.equal(parseTaskCron("not a cron"), null);
    assert.equal(parseTaskCron(""), null);
    assert.equal(parseTaskCron(null), null);
  });
});

describe("nextCronOccurrence", () => {
  it("computes the next firing in UTC regardless of the process timezone", () => {
    // Regression: without tz pinned, this returns 05:00Z on a JST machine
    // (14:00 read as local time) — which made shared-DB re-arms alternate a
    // daily task between 14:00 UTC and 14:00 JST, firing it twice a day.
    assert.equal(
      nextCronOccurrence("0 14 * * *", new Date("2026-07-29T00:00:00Z")),
      "2026-07-29T14:00:00.000Z",
    );
    assert.equal(
      nextCronOccurrence("0 14 * * *", new Date("2026-07-29T14:00:00Z")),
      "2026-07-30T14:00:00.000Z",
    );
  });

  it("returns null for malformed expressions", () => {
    assert.equal(nextCronOccurrence("bogus", new Date()), null);
  });
});

describe("invalidScheduleInput", () => {
  it("flags a non-empty cron or start_at that parsing dropped, and nothing else", () => {
    assert.match(invalidScheduleInput({ cron: "0 9 * *" }, null, null) ?? "", /not a valid 5-field/);
    assert.match(invalidScheduleInput({ start_at: "next monday" }, null, null) ?? "", /not an ISO-8601/);
    // Valid values, explicit clears (null / ""), and absent keys all pass.
    assert.equal(invalidScheduleInput({ cron: "0 9 * * *" }, "0 9 * * *", null), null);
    assert.equal(invalidScheduleInput({ cron: null, start_at: "" }, null, null), null);
    assert.equal(invalidScheduleInput({}, null, null), null);
    assert.equal(invalidScheduleInput(null, null, null), null);
  });
});

describe("isAgentSchedule", () => {
  const ticket = {
    assignee_type: "agent",
    trigger_kind: "schedule",
    cron: null as string | null,
    start_at: null as string | null,
  };

  it("needs a cron or a start_at, not just the default trigger_kind", () => {
    // Regression: `trigger_kind` defaults to 'schedule' on every non-watcher
    // ticket, so checking it alone let chat delete any agent board Task.
    assert.equal(isAgentSchedule(ticket), false);
    assert.equal(isAgentSchedule({ ...ticket, cron: "0 9 * * *" }), true);
    assert.equal(isAgentSchedule({ ...ticket, start_at: "2026-11-01T09:00:00Z" }), true);
  });

  it("excludes people's tickets and Drive watchers", () => {
    assert.equal(isAgentSchedule({ ...ticket, assignee_type: "user", cron: "0 9 * * *" }), false);
    assert.equal(
      isAgentSchedule({ ...ticket, trigger_kind: "drive_watch", start_at: "2026-11-01T09:00:00Z" }),
      false,
    );
  });
});

describe("startAtOnReactivation", () => {
  // Thursday 15:00 UTC; the daily 09:00 schedule's stale next run is Monday's.
  const now = new Date("2026-10-15T15:00:00Z");
  const base = {
    fromStatus: "backlog",
    toStatus: "in_progress" as string | undefined,
    cron: "0 9 * * *" as string | null,
    startAt: "2026-10-12T09:00:00.000Z" as string | null,
    now,
  };

  it("moves a stale next run to the next occurrence on resume from paused or done", () => {
    // Regression: resume from `backlog` kept Monday's start_at, so the
    // dispatcher fired a catch-up run the moment the schedule was resumed.
    assert.equal(startAtOnReactivation(base), "2026-10-16T09:00:00.000Z");
    assert.equal(startAtOnReactivation({ ...base, fromStatus: "done" }), "2026-10-16T09:00:00.000Z");
    assert.equal(startAtOnReactivation({ ...base, startAt: null }), "2026-10-16T09:00:00.000Z");
  });

  it("keeps a next run that is still ahead", () => {
    assert.equal(startAtOnReactivation({ ...base, startAt: "2026-10-16T09:00:00.000Z" }), null);
  });

  it("only fires on a move from a non-runnable to a runnable status", () => {
    assert.equal(startAtOnReactivation({ ...base, toStatus: undefined }), null);
    assert.equal(startAtOnReactivation({ ...base, toStatus: "backlog" }), null);
    assert.equal(startAtOnReactivation({ ...base, toStatus: "done" }), null);
    assert.equal(startAtOnReactivation({ ...base, fromStatus: "in_progress" }), null);
    // Legacy `todo` already counted as active, so moving it on is not a resume.
    assert.equal(startAtOnReactivation({ ...base, fromStatus: "todo" }), null);
  });

  it("leaves a one-time run alone", () => {
    assert.equal(startAtOnReactivation({ ...base, cron: null }), null);
  });
});
