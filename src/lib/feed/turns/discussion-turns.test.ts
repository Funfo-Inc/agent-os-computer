import assert from "node:assert/strict";
import { test } from "node:test";

import {
  artifactIntroLines,
  artifactTitle,
  mentionOrderLine,
  ticketChannelTitle,
  ticketIntroLines,
} from "@/lib/discussion/surface-copy";

import { renderConversationContext, rowsSinceAgentSpoke, type ContextRow } from "./context";
import { dispatchTurns } from "./dispatch";
import { usesProjectTurnEngine, usesTicketTurnEngine } from "./engine";
import { catchUpPage, parseEventCursor, projectEventStream, ticketEventStream } from "./events-page";
import { pendingRepliesForTurns } from "./pending";
import type { TurnDelivery } from "./types";

function row(id: string, overrides: Partial<ContextRow> = {}): ContextRow {
  return {
    id,
    body: `message ${id}`,
    author_id: "user-1",
    agent_id: null,
    status: "complete",
    created_at: "2026-10-22T00:00:00Z",
    ...overrides,
  };
}

test("context starts after the agent's own latest message and skips unfinished cards and the turn's messages", () => {
  const newestFirst = [
    row("m5"),
    row("m4", { status: "streaming", agent_id: "other" }),
    row("m3", { author_id: null, agent_id: "other" }),
    row("m2", { author_id: null, agent_id: "agent-1" }),
    row("m1"),
  ];
  assert.deepEqual(
    rowsSinceAgentSpoke(newestFirst, "agent-1", new Set(["m5"])).map((r) => r.id),
    ["m3"],
    "only what the agent hasn't read, oldest first",
  );
  assert.deepEqual(
    rowsSinceAgentSpoke(newestFirst, "agent-9", new Set()).map((r) => r.id),
    ["m1", "m2", "m3", "m5"],
    "an agent that never spoke here reads the recent window",
  );
});

test("context renders speakers by name and is null when nothing is left", () => {
  const text = renderConversationContext({
    rows: [row("m1", { body: "line one\nline two" }), row("m2", { author_id: null, agent_id: "a2" })],
    locale: "en",
    names: new Map([["user:user-1", "Wei"]]),
    agentNames: new Map([["a2", "Ben"]]),
    budget: 10_000,
  });
  assert.ok(text);
  assert.match(text, /^Recent messages in this thread \(oldest first\):/);
  assert.match(text, /- Wei: line one\n  line two/);
  assert.match(text, /- Ben: message m2/);
  assert.equal(
    renderConversationContext({ rows: [], locale: "en", names: new Map(), agentNames: new Map(), budget: 100 }),
    null,
  );
});

test("project and ticket surfaces keep the old engine's wording", () => {
  const page = artifactIntroLines({
    locale: "en",
    kind: "page",
    ref: "notes/plan.md",
    name: artifactTitle("page", "notes/plan.md", null),
    projectId: "p1",
    projectName: "Launch",
  });
  assert.match(page[0], /the page "plan" in the Agent OS project "Launch"/);
  assert.ok(page.some((line) => line.includes("p1")), "a page discussion points at the page's file");
  assert.ok(page.some((line) => /already looking at it/.test(line)), "and says not to link back to it");
  assert.equal(artifactIntroLines({ locale: "en", kind: "table", ref: "t", name: "T", projectId: "p1", projectName: "L" }).length, 3);
  assert.deepEqual(ticketIntroLines("en", { title: "Fix it", description: null }).length, 1);
  assert.match(ticketIntroLines("ja", { title: "直す", description: "詳細" }).join("\n"), /詳細/);
  assert.equal(ticketChannelTitle("   "), "Ticket");
  assert.equal(mentionOrderLine("en", ["Ada"]), null, "one agent needs no order line");
  assert.match(mentionOrderLine("en", ["Ada", "Ben"]) ?? "", /in this order: Ada, Ben/);
});

test("projects and tickets are on the turn engine unless either is switched back", () => {
  assert.equal(usesProjectTurnEngine({ agent_engine: "turns" }), true);
  assert.equal(usesProjectTurnEngine({ agent_engine: "legacy" }), false);
  assert.equal(usesProjectTurnEngine(null), false);
  assert.equal(usesTicketTurnEngine({ agent_engine: "turns" }, null), true);
  assert.equal(usesTicketTurnEngine({ agent_engine: "turns" }, { agent_engine: "turns" }), true);
  assert.equal(usesTicketTurnEngine({ agent_engine: "legacy" }, { agent_engine: "turns" }), false);
  assert.equal(usesTicketTurnEngine({ agent_engine: "turns" }, { agent_engine: "legacy" }), false);
});

test("discussion catch-up pages by sequence and resets past a pruned gap", () => {
  assert.equal(projectEventStream("p1"), "project:p1");
  assert.equal(ticketEventStream("t1"), "ticket:t1");
  assert.equal(parseEventCursor(null), 0);
  assert.equal(parseEventCursor("12"), 12);
  assert.equal(parseEventCursor("-1"), null);
  assert.deepEqual(catchUpPage([{ seq: 4 }, { seq: 5 }], 3, 5), {
    events: [{ seq: 4 }, { seq: 5 }],
    last_seq: 5,
    has_more: false,
    reset: false,
  });
  assert.equal(catchUpPage([{ seq: 9 }], 3, 9).reset, true, "a first event past after+1 means pruned");
  assert.equal(catchUpPage([], 3, 9).reset, true, "nothing left but the counter moved on");
  assert.equal(catchUpPage([], 9, 9).reset, false, "caught up");
  assert.equal(catchUpPage([{ seq: 1 }, { seq: 2 }, { seq: 3 }], 0, 3, 2).has_more, true);
});

test("the dispatcher delivers project and ticket turns like group turns", async () => {
  const deliveries: TurnDelivery[] = (["project", "ticket"] as const).map((surface, index) => ({
    turn: {
      id: `turn-${surface}`,
      tenant_id: "tenant-1",
      surface,
      conversation_key: surface === "project" ? "topic:topic-1" : "ticket:ticket-1",
      channel_id: null,
      project_id: surface === "project" ? "project-1" : null,
      anchor_kind: surface === "project" ? "topic" : null,
      anchor_ref: surface === "project" ? "topic-1" : null,
      ticket_id: surface === "ticket" ? "ticket-1" : null,
      client_conversation_id: null,
      mention_depth: 0,
      agent_id: "agent-1",
      agent_slug: "ada",
      status: "ready",
      trigger_message_id: `m${index}`,
      after_turn_id: null,
      attempts: 0,
      redeliveries: 0,
      reply_message_id: null,
      last_error: null,
      requested_by: "user-1",
      locale: "en",
      created_at: "2026-10-22T00:00:00Z",
      delivered_at: null,
      first_frame_at: null,
      completed_at: null,
      inputs: [{ message_id: `m${index}`, delivered_at: null }],
    },
    channel: null,
    conversation: {
      surface,
      key: surface === "project" ? "topic:topic-1" : "ticket:ticket-1",
      channel_id: null,
      project_id: surface === "project" ? "project-1" : null,
      anchor_kind: surface === "project" ? "topic" : null,
      anchor_ref: surface === "project" ? "topic-1" : null,
      ticket_id: surface === "ticket" ? "ticket-1" : null,
      client_conversation_id: null,
    },
    inputs: [
      {
        id: `m${index}`,
        parent_id: null,
        author_id: "user-1",
        agent_id: null,
        body: "@ada hi",
        status: "complete",
        card: null,
        turn_id: null,
        seq: 1,
        reactions: {},
        created_at: "2026-10-22T00:00:00Z",
        updated_at: "2026-10-22T00:00:00Z",
      },
    ],
  }));
  const delivered: string[] = [];
  const summary = await dispatchTurns({
    claim: async () => deliveries,
    deliver: async () => ({ ok: true }),
    markDelivered: async (turnId, ids) => delivered.push(`${turnId}:${ids.join(",")}`),
    markFailed: async () => assert.fail("nothing fails"),
    cancel: async () => assert.fail("nothing is empty"),
  });
  assert.deepEqual(summary, { claimed: 2, delivered: 2, failed: 0, empty: 0 });
  assert.deepEqual(delivered.sort(), ["turn-project:m0", "turn-ticket:m1"]);
});

test("a discussion's live turns render as its waiting / typing rows", () => {
  assert.deepEqual(
    pendingRepliesForTurns([{ id: "t1", agent_id: "a1", status: "queued", threadRootId: "root" }]).map((r) => r.status),
    ["waiting"],
  );
});

// What the migration itself must hold (who may call what, what stays closed to
// a browser) is checked on the schema: supabase/tests/service_only_objects.test.sql.
