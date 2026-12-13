import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { TaskTicket } from "@/components/shell/types";
import { compareTasksByDue, isTaskOverdue, taskDue, taskGroup, ticketPeople } from "./task-groups";

const ME = "11111111-1111-4111-8111-111111111111";
const AYA = "22222222-2222-4222-8222-222222222222";

function ticket(overrides: Partial<TaskTicket>): TaskTicket {
  return {
    id: "t1",
    title: "Send the quote",
    status: "backlog",
    assignee_type: "user",
    assignee_user_id: null,
    assignee_agent_id: null,
    assignees: [],
    created_by: ME,
    trigger_kind: "schedule",
    cron: null,
    start_at: null,
    updated_at: "2026-12-11T00:00:00Z",
    comment_count: 0,
    ...overrides,
  } as TaskTicket;
}

const person = (userId: string) => ({ assignee_type: "user" as const, user_id: userId, agent_id: null, agent: null });

describe("taskGroup", () => {
  it("puts a task the caller is on under For me, whoever asked", () => {
    assert.equal(taskGroup(ticket({ assignee_user_id: ME }), ME), "for_me");
    assert.equal(taskGroup(ticket({ created_by: AYA, assignees: [person(ME)] }), ME), "for_me");
  });

  it("puts a task the caller gave someone else under Waiting on others", () => {
    assert.equal(taskGroup(ticket({ assignee_user_id: AYA, assignees: [person(AYA)] }), ME), "waiting");
  });

  it("puts an agent's task under Agents' tasks, even with people on it", () => {
    assert.equal(
      taskGroup(ticket({ assignee_type: "agent", assignee_agent_id: "a1", assignees: [person(ME)] }), ME),
      "agents",
    );
  });

  it("reads every person's task as the caller's until the caller is known", () => {
    assert.equal(taskGroup(ticket({ assignee_user_id: AYA }), null), "for_me");
  });
});

describe("ticketPeople", () => {
  it("lists the primary person first, without repeats", () => {
    assert.deepEqual(
      ticketPeople(ticket({ assignee_user_id: AYA, assignees: [person(AYA), person(ME)] })),
      [AYA, ME],
    );
  });
});

describe("due dates", () => {
  const now = new Date("2026-12-11T12:00:00Z");

  it("reads a person's start_at as the due date, never an agent's", () => {
    assert.equal(taskDue(ticket({ start_at: "2026-12-14T00:00:00Z" }))?.toISOString(), "2026-12-14T00:00:00.000Z");
    assert.equal(taskDue(ticket({ assignee_type: "agent", start_at: "2026-12-14T00:00:00Z" })), null);
    assert.equal(taskDue(ticket({ start_at: "not a date" })), null);
  });

  it("calls a past due date overdue only while the task is open", () => {
    assert.equal(isTaskOverdue(ticket({ start_at: "2026-12-10T00:00:00Z" }), now), true);
    assert.equal(isTaskOverdue(ticket({ start_at: "2026-12-10T00:00:00Z", status: "done" }), now), false);
    assert.equal(isTaskOverdue(ticket({ start_at: "2026-12-12T00:00:00Z" }), now), false);
    assert.equal(isTaskOverdue(ticket({}), now), false);
  });

  it("orders by soonest due, then the undated by recency", () => {
    const sorted = [
      ticket({ id: "undated-old", updated_at: "2026-12-01T00:00:00Z" }),
      ticket({ id: "later", start_at: "2026-12-20T00:00:00Z" }),
      ticket({ id: "undated-new", updated_at: "2026-12-10T00:00:00Z" }),
      ticket({ id: "overdue", start_at: "2026-12-09T00:00:00Z" }),
    ].sort(compareTasksByDue);
    assert.deepEqual(sorted.map((t) => t.id), ["overdue", "later", "undated-new", "undated-old"]);
  });
});
