import assert from "node:assert/strict";
import { test } from "node:test";

import type { ChatMessage } from "@/components/shell/types";
import { loadRunAnchorTimes } from "./run-anchor-times";
import { composeHydratedTranscript, matchActiveRunAnchor } from "./transcript-compose";

// Timings from the reported scheduled-task thread. Its kickoff is a user row
// too, even though only the later sends have trigger_kind = 'chat'.
const runs = [
  { id: "task", trigger_kind: "task", created_at: "2026-10-28T05:00:34.311763Z" },
  { id: "chat1", trigger_kind: "chat", created_at: "2026-10-28T05:08:52.639994Z" },
  { id: "chat2", trigger_kind: "chat", created_at: "2026-10-28T05:10:57.800905Z" },
  { id: "chat3", trigger_kind: "chat", created_at: "2026-10-28T05:12:15.033954Z" },
].map((run) => ({ ...run, tenant_id: "tenant", session_id: "thread" }));
const users = [
  { id: "kickoff", created_at: "2026-10-28T05:00:34.471Z" },
  { id: "u1", created_at: "2026-10-28T05:08:53.147Z" },
  { id: "u2", created_at: "2026-10-28T05:10:58.100Z" },
  { id: "u3", created_at: "2026-10-28T05:12:15.323Z" },
];

function database() {
  let rows = [
    ...runs,
    { ...runs[0], id: "other-thread", session_id: "other" },
    { ...runs[0], id: "other-tenant", tenant_id: "other" },
  ];
  const query = {
    from(table: string) { assert.equal(table, "background_agent_runs"); return this; },
    select() { return this; },
    eq(key: keyof typeof rows[number], value: string) {
      rows = rows.filter((row) => row[key] === value);
      return this;
    },
    order(key: "created_at", options: { ascending: boolean }) {
      assert.equal(options.ascending, true);
      rows.sort((a, b) => a[key].localeCompare(b[key]));
      return this;
    },
    async limit(count: number) { return { data: rows.slice(0, count) }; },
  };
  return query as unknown as Parameters<typeof loadRunAnchorTimes>[0];
}

test("task kickoff keeps its own run instead of stealing a later chat run", async () => {
  const times = await loadRunAnchorTimes(database(), "tenant", "thread");
  assert.deepEqual(times.map((run) => run.id), ["task", "chat1", "chat2", "chat3"]);
  for (let i = 1; i < runs.length; i++) {
    const availableRuns = times.slice(0, i + 1);
    assert.equal(matchActiveRunAnchor(users.slice(0, i), availableRuns, runs[i].id), null,
      "before this send commits, no earlier user message can anchor its run");
    assert.equal(matchActiveRunAnchor(users.slice(0, i + 1), availableRuns, runs[i].id), users[i].id);
  }
});

test("sending thanks in a task thread keeps the preceding answer in place", async () => {
  const times = await loadRunAnchorTimes(database(), "tenant", "thread");
  const committed: ChatMessage[] = users.slice(0, 3).flatMap(({ id }) => [
    { id, role: "human" as const, author: "You", body: id, time: "now" },
    { id: `answer-${id}`, role: "agent" as const, author: "Agent", body: `answer-${id}`, time: "now" },
  ]);
  const anchor = matchActiveRunAnchor(users.slice(0, 3), times, "chat3");
  const messages = composeHydratedTranscript({
    committed,
    activeTurnAnchorId: anchor,
    hasActiveRun: true,
    localTail: [{ id: "thanks", role: "human", author: "You", body: "Thanks", time: "now" }],
    liveRegion: [{ id: "live", role: "agent", author: "Agent", body: "", time: "now", status: "streaming" }],
  });
  assert.deepEqual(messages.map((message) => message.id), [
    "kickoff", "answer-kickoff", "u1", "answer-u1", "u2", "answer-u2", "thanks", "live",
  ]);
});
