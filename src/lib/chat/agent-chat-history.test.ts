import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/types";

// `agent-chat-history` and what it imports are `server-only`; stub the guard
// the way the repo's other server-module tests do, then import dynamically.
const require = createRequire(import.meta.url);
const serverOnlyPath = require.resolve("server-only");
require.cache[serverOnlyPath] = {
  id: serverOnlyPath, filename: serverOnlyPath, loaded: true, exports: {}, children: [], paths: [],
} as unknown as NodeModule;

const OWNER = "owner";
const MEMBER = "member";
const SWITCH_ON_AT = "2026-11-11T09:00:00.000Z";

type Row = {
  id: string;
  title: string | null;
  user_id: string | null;
  channel_platform: string | null;
  created_at: string | null;
  last_message_at: string | null;
};

const ROWS: Row[] = [
  { id: "owner-own", title: "Mine", user_id: OWNER, channel_platform: null, created_at: "2026-11-11T10:00:00.000Z", last_message_at: "2026-11-11T10:05:00.000Z" },
  { id: "member-before", title: "Before the switch", user_id: MEMBER, channel_platform: null, created_at: "2026-11-11T08:00:00.000Z", last_message_at: "2026-11-11T12:00:00.000Z" },
  { id: "member-after", title: "After the switch", user_id: MEMBER, channel_platform: null, created_at: "2026-11-11T11:00:00.000Z", last_message_at: "2026-11-11T11:30:00.000Z" },
  { id: "lark-dm", title: null, user_id: null, channel_platform: "lark", created_at: "2026-11-10T00:00:00.000Z", last_message_at: "2026-11-11T07:00:00.000Z" },
];

/**
 * A `chat_sessions` stand-in that applies the filters `listAgentChats` sends,
 * so the test exercises the query each kind really makes. `gte` on
 * `created_at` is deliberately NOT applied: the row-by-row rule has to hold
 * even if the database narrowing were ever dropped.
 */
function fakeAdmin(rows: Row[] = ROWS) {
  const queries: string[][] = [];
  const admin = {
    from(table: string) {
      assert.equal(table, "chat_sessions");
      let result = [...rows];
      const applied: string[] = [];
      queries.push(applied);
      const chain = {
        select: () => chain,
        eq(column: string, value: unknown) {
          applied.push(`eq:${column}`);
          if (column === "user_id") result = result.filter((row) => row.user_id === value);
          return chain;
        },
        neq(column: string, value: unknown) {
          applied.push(`neq:${column}`);
          if (column === "user_id") result = result.filter((row) => row.user_id !== value);
          return chain;
        },
        is(column: string, value: unknown) {
          applied.push(`is:${column}`);
          if (column === "channel_platform" && value === null) result = result.filter((row) => row.channel_platform === null);
          return chain;
        },
        not(column: string, operator: string, value: unknown) {
          applied.push(`not:${column}`);
          if (operator === "is" && value === null) result = result.filter((row) => row[column as keyof Row] !== null);
          return chain;
        },
        gte(column: string) { applied.push(`gte:${column}`); return chain; },
        lte(column: string, value: string) {
          applied.push(`lte:${column}`);
          result = result.filter((row) => (row.created_at ?? "") <= value);
          return chain;
        },
        or(filter: string) {
          applied.push(`or:${filter}`);
          const from = /last_message_at\.gte\.([^,]+)/.exec(filter)?.[1];
          if (from) result = result.filter((row) => (row.last_message_at ?? row.created_at ?? "") >= from);
          return chain;
        },
        order: () => chain,
        limit: () => chain,
        then(resolve: (value: { data: Row[]; error: null }) => unknown) {
          return Promise.resolve({ data: result, error: null }).then(resolve);
        },
      };
      return chain;
    },
  };
  return { admin: admin as unknown as SupabaseClient<Database>, queries };
}

const agentOn = { id: "agent-1", owner_user_id: OWNER, run_visibility: "public", chat_history_shared_at: SWITCH_ON_AT };

async function list(over: Partial<Parameters<typeof import("./agent-chat-history").listAgentChats>[1]>, rows?: Row[]) {
  const { listAgentChats } = await import("./agent-chat-history");
  const { admin, queries } = fakeAdmin(rows);
  const out = await listAgentChats(admin, {
    tenantId: "tenant-1",
    userId: OWNER,
    tenantRole: "member",
    agent: agentOn,
    kinds: ["own", "member", "channel"],
    limit: 50,
    ...over,
  });
  return { ...out, queries, ids: out.chats.map((chat) => `${chat.kind}:${chat.id}`) };
}

test("the owner sees their own chats, the agent's channel conversations, and other people's chats since the switch", async () => {
  const { ids, chats } = await list({});
  assert.deepEqual(ids, ["member:member-after", "own:owner-own", "channel:lark-dm"]);
  // Channel conversations carry no person; a member's chat does.
  assert.equal(chats.find((chat) => chat.kind === "channel")?.userId, null);
  assert.equal(chats.find((chat) => chat.kind === "member")?.userId, MEMBER);
});

test("a chat from before the switch is never listed, even if it is still active", async () => {
  const { ids } = await list({ kinds: ["member"] });
  assert.deepEqual(ids, ["member:member-after"]);
});

test("nobody but the agent's owner is given other people's chats", async () => {
  // An agent computer owner/admin who doesn't own the agent: no member query at all.
  for (const tenantRole of ["owner", "admin", "member"] as const) {
    const { ids, queries } = await list({ userId: "someone-else", tenantRole, kinds: ["member"] });
    assert.deepEqual(ids, []);
    assert.equal(queries.length, 0, `${tenantRole}: the member query must not even run`);
  }
  // The person who chatted lists only their own chats.
  const mine = await list({ userId: MEMBER, kinds: ["own", "member"] });
  // Newest activity first; their pre-switch chat is theirs to list like any other.
  assert.deepEqual(mine.ids, ["own:member-before", "own:member-after"]);
});

test("with the switch off the owner gets no member chats", async () => {
  const { ids, queries } = await list({ agent: { ...agentOn, chat_history_shared_at: null }, kinds: ["member"] });
  assert.deepEqual(ids, []);
  assert.equal(queries.length, 0);
});

test("a window keeps the chats active in it", async () => {
  // 11:00–12:00 on the 11th: the member's chat (11:00–11:30) is in; the
  // owner's own (ended 10:05) and the Lark DM (ended 07:00) are not.
  const { ids } = await list({ from: "2026-11-11T11:00:00.000Z", to: "2026-11-11T12:00:00.000Z" });
  assert.deepEqual(ids, ["member:member-after"]);
});

test("a private agent's channel conversations need run access", async () => {
  const privateAgent = { ...agentOn, run_visibility: "private" };
  // The owner may run it.
  const owner = await list({ agent: privateAgent, kinds: ["channel"] });
  assert.deepEqual(owner.ids, ["channel:lark-dm"]);
});
