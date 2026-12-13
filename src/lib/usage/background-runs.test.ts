import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

const require = createRequire(import.meta.url);
function stub(path: string, exports: unknown) {
  const id = require.resolve(path);
  require.cache[id] = {
    id, filename: id, loaded: true, exports, children: [], paths: [],
  } as unknown as NodeModule;
}
stub("server-only", {});

type Row = Record<string, unknown>;
const tables: Record<string, Row[]> = {
  background_agent_runs: [
    // Cody: a failed task run, two failed chat turns (Bob's own chat is the
    // newer one), a cancelled one and a success.
    { tenant_id: "t", agent_id: "cody", status: "failed", trigger_kind: "task_ticket", session_id: "task-1", created_at: "2026-12-04T01:00:00Z" },
    { tenant_id: "t", agent_id: "cody", status: "failed", trigger_kind: "chat", session_id: "alice-chat", created_at: "2026-12-04T02:00:00Z" },
    { tenant_id: "t", agent_id: "cody", status: "failed", trigger_kind: "process_follow_up", session_id: "bob-chat", created_at: "2026-12-04T03:00:00Z" },
    { tenant_id: "t", agent_id: "cody", status: "cancelled", trigger_kind: "chat", session_id: "bob-chat", created_at: "2026-12-04T04:00:00Z" },
    { tenant_id: "t", agent_id: "cody", status: "succeeded", trigger_kind: "chat", session_id: "bob-chat", created_at: "2026-12-04T05:00:00Z" },
    // Ada: her only failure is in Alice's chat.
    { tenant_id: "t", agent_id: "ada", status: "failed", trigger_kind: "chat", session_id: "alice-chat-2", created_at: "2026-12-04T06:00:00Z" },
    // Another tenant's run never counts.
    { tenant_id: "other", agent_id: "cody", status: "failed", trigger_kind: "chat", session_id: "bob-chat", created_at: "2026-12-04T07:00:00Z" },
  ],
  agents: [
    { tenant_id: "t", id: "cody", name: "Claude Code Cody", slug: "claude-code" },
    { tenant_id: "t", id: "ada", name: "Codex Ada", slug: "codex" },
  ],
  chat_sessions: [
    { tenant_id: "t", id: "bob-chat", user_id: "bob" },
    { tenant_id: "t", id: "alice-chat", user_id: "alice" },
    { tenant_id: "t", id: "alice-chat-2", user_id: "alice" },
  ],
};

const db = {
  from(table: string) {
    let rows = [...(tables[table] ?? [])];
    const query = {
      select: () => query,
      eq: (key: string, value: unknown) => { rows = rows.filter((row) => row[key] === value); return query; },
      in: (key: string, values: unknown[]) => { rows = rows.filter((row) => values.includes(row[key])); return query; },
      gte: (key: string, value: string) => { rows = rows.filter((row) => String(row[key]) >= value); return query; },
      lte: (key: string, value: string) => { rows = rows.filter((row) => String(row[key]) <= value); return query; },
      limit: () => query,
      then: (resolve: (value: { data: Row[]; error: null }) => unknown) => resolve({ data: rows, error: null }),
    };
    return query;
  },
};
stub("../supabase/server", { supabaseAdmin: () => db });

const window = { start: "2026-12-04T00:00:00Z", end: "2026-12-05T00:00:00Z" };

test("failures split into background runs and chat turns", async () => {
  const { loadBackgroundRunVolume } = await import("./background-runs");
  const volume = await loadBackgroundRunVolume("t", window as never, "bob");
  assert.equal(volume.total, 6);
  assert.equal(volume.failed, 1);
  assert.equal(volume.failedChats, 3);
  const cody = volume.agents.find((agent) => agent.slug === "claude-code");
  assert.deepEqual(cody, {
    name: "Claude Code Cody", slug: "claude-code", total: 5,
    failed: 1, failedChats: 2, failedChatSessionId: "bob-chat",
  });
});

test("a failed chat turn in someone else's chat is counted, never linked", async () => {
  const { loadBackgroundRunVolume } = await import("./background-runs");
  const asBob = await loadBackgroundRunVolume("t", window as never, "bob");
  const ada = asBob.agents.find((agent) => agent.slug === "codex");
  assert.equal(ada?.failedChats, 1);
  assert.equal(ada?.failedChatSessionId, null);

  // With no viewer, no chat is handed back at all.
  const anonymous = await loadBackgroundRunVolume("t", window as never);
  assert.ok(anonymous.agents.every((agent) => agent.failedChatSessionId === null));
});

test("each viewer is sent to their own newest failed chat", async () => {
  const { loadBackgroundRunVolume } = await import("./background-runs");
  // Bob's chat failed after Alice's: Alice still lands in hers, never in Bob's.
  const asAlice = await loadBackgroundRunVolume("t", window as never, "alice");
  const cody = asAlice.agents.find((agent) => agent.slug === "claude-code");
  assert.equal(cody?.failedChatSessionId, "alice-chat");
  const ada = asAlice.agents.find((agent) => agent.slug === "codex");
  assert.equal(ada?.failedChatSessionId, "alice-chat-2");
});
