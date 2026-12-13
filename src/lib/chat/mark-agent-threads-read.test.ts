import assert from "node:assert/strict";
import { test } from "node:test";
import { createClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/types";
import { markAgentThreadsRead } from "./mark-agent-threads-read";
import { hasUnreadReply } from "./unread";

const INPUT = { tenantId: "tenant-a", userId: "me", agentSlug: "agent-a" };
const OLD_REPLY = "2020-01-01T00:00:00.000Z";
type Session = {
  id: string;
  user_id: string | null;
  tenant_id: string;
  slug: string;
  channel_platform: string | null;
  last_reply_at: string | null;
};
const session = (id: string, overrides: Partial<Session> = {}): Session => ({
  id, user_id: "me", tenant_id: "tenant-a", slug: "agent-a",
  channel_platform: null, last_reply_at: OLD_REPLY, ...overrides,
});

function database(sessions: Session[], options: {
  shares?: Array<{ session_id: string; user_id: string }>;
  failTable?: string;
} = {}) {
  const writes: Database["public"]["Tables"]["chat_session_read_state"]["Insert"][] = [];
  const cutoffs: string[] = [];
  let sessionPages = 0;
  const admin = createClient<Database>("https://database.example", "test-key", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input, init) => {
        const url = new URL(String(input));
        const table = url.pathname.split("/").pop();
        const q = url.searchParams;
        if (table === options.failTable) {
          return Response.json({ message: "database unavailable" }, { status: 500 });
        }
        if (table === "chat_sessions") {
          sessionPages++;
          assert.equal(q.get("tenant_id"), "eq.tenant-a");
          assert.equal(q.get("agents.slug"), "eq.agent-a");
          assert.equal(q.get("channel_platform"), "is.null");
          assert.match(q.get("select")!, /agents!inner/);
          assert.equal(q.get("order"), "id.asc");
          const cutoff = q.get("last_reply_at")!.slice(4);
          cutoffs.push(cutoff);
          const after = q.get("id")?.slice(3);
          const rows = sessions.filter((s) =>
            s.tenant_id === "tenant-a" && s.slug === "agent-a" && !s.channel_platform &&
            s.last_reply_at && s.last_reply_at <= cutoff && (!after || s.id > after),
          ).sort((a, b) => a.id.localeCompare(b.id)).slice(0, Number(q.get("limit")));
          return Response.json(rows.map((s) => ({ id: s.id, user_id: s.user_id, agents: { slug: s.slug } })));
        }
        if (table === "chat_session_shares") {
          assert.equal(q.get("user_id"), "eq.me");
          const ids = q.get("session_id")!.slice(4, -1).split(",");
          return Response.json((options.shares ?? []).filter((s) => s.user_id === "me" && ids.includes(s.session_id)));
        }
        assert.equal(table, "chat_session_read_state");
        assert.equal(init?.method, "POST");
        assert.equal(q.get("on_conflict"), "session_id,user_id");
        writes.push(...JSON.parse(String(init?.body)));
        return new Response(null, { status: 201 });
      },
    },
  });
  return { admin, writes, cutoffs, get sessionPages() { return sessionPages; } };
}

test("marks only the caller's owned/shared conversations for the selected agent and tenant", async () => {
  const db = database([
    session("owned"),
    session("shared", { user_id: "other" }),
    session("private", { user_id: "other" }),
    session("someone-elses-share", { user_id: "other" }),
    session("surface", { user_id: null }),
    session("other-agent", { slug: "agent-b" }),
    session("other-tenant", { tenant_id: "tenant-b" }),
    session("channel", { channel_platform: "lark" }),
    session("no-reply", { last_reply_at: null }),
    session("new-reply", { last_reply_at: "9999-01-01T00:00:00.000Z" }),
  ], { shares: [
    { session_id: "shared", user_id: "me" },
    { session_id: "someone-elses-share", user_id: "another-reader" },
  ] });
  const result = await markAgentThreadsRead(db.admin, INPUT);
  assert.deepEqual(result.session_ids, ["owned", "shared"]);
  assert.deepEqual(db.writes, ["owned", "shared"].map((id) => ({
    session_id: id, user_id: "me", tenant_id: "tenant-a", last_read_at: result.last_read_at,
  })));
});

test("walks past the first page with one cutoff and leaves later replies unread", async () => {
  const db = database(Array.from({ length: 401 }, (_, i) => session(`thread-${String(i).padStart(4, "0")}`)));
  const result = await markAgentThreadsRead(db.admin, INPUT);
  assert.equal(db.sessionPages, 3);
  assert.equal(new Set(result.session_ids).size, 401);
  assert.equal(db.writes.length, 401);
  assert.deepEqual([...new Set(db.cutoffs)], [result.last_read_at]);
  assert.ok(db.writes.every((row) => row.last_read_at === result.last_read_at));
  const nextReply = new Date(Date.parse(result.last_read_at) + 1).toISOString();
  assert.equal(hasUnreadReply({ lastReplyAt: nextReply, lastReadAt: result.last_read_at, activeRunStatus: null, channelPlatform: null }), true);
});

test("does not report success when share lookup or a read-state write fails", async () => {
  for (const failTable of ["chat_sessions", "chat_session_shares", "chat_session_read_state"]) {
    const db = database([session("owned"), session("shared", { user_id: "other" })], { failTable });
    await assert.rejects(markAgentThreadsRead(db.admin, INPUT), /database unavailable/);
    assert.equal(db.writes.length, 0);
  }
});

test("no matching conversations is a no-op", async () => {
  const db = database([]);
  const result = await markAgentThreadsRead(db.admin, INPUT);
  assert.deepEqual(result.session_ids, []);
  assert.deepEqual(db.writes, []);
});
