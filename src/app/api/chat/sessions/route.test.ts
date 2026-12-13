import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { beforeEach, test } from "node:test";
import { NextRequest } from "next/server";

const require = createRequire(import.meta.url);
function stub(path: string, exports: unknown) {
  const id = require.resolve(path);
  require.cache[id] = {
    id,
    filename: id,
    loaded: true,
    exports,
    children: [],
    paths: [],
  } as unknown as NodeModule;
}

type Call = { table: string; op: string; args: unknown[] };
let calls: Call[] = [];

const SESSION = {
  id: "s1",
  title: "Hello",
  last_message_at: "2026-11-20T00:00:00.000Z",
  last_reply_at: null,
  pinned_at: null,
  created_at: "2026-11-20T00:00:00.000Z",
  agent_id: "agent-fiona",
  user_id: "me",
  delegation: null,
  channel_platform: null,
  agents: { id: "agent-fiona", slug: "fiona", name: "Fiona", model: null },
};

function rowsFor(table: string, tableCalls: Call[]): unknown[] {
  if (table === "agents") {
    const slug = tableCalls.find((c) => c.op === "eq" && c.args[0] === "slug")?.args[1];
    return slug === "fiona" ? [{ id: "agent-fiona" }] : [];
  }
  if (table === "chat_sessions") return [SESSION];
  return [];
}

// A PostgREST builder stand-in: every filter is recorded, and awaiting it
// (or `maybeSingle()`) answers with the rows `rowsFor` gives that table.
function builder(table: string) {
  const own: Call[] = [];
  const result = () => ({ data: rowsFor(table, own), error: null });
  const proxy: unknown = new Proxy(
    {},
    {
      get(_target, prop) {
        if (prop === "then") {
          return (resolve: (v: unknown) => unknown) => resolve(result());
        }
        if (prop === "maybeSingle") {
          return async () => ({ data: result().data[0] ?? null, error: null });
        }
        return (...args: unknown[]) => {
          const call = { table, op: String(prop), args };
          own.push(call);
          calls.push(call);
          return proxy;
        };
      },
    },
  );
  return proxy;
}

const db = {
  from: (table: string) => builder(table),
  auth: { admin: { getUserById: async () => ({ data: null, error: null }) } },
};

stub("server-only", {});
stub("../../../../lib/supabase/server", { supabaseAdmin: () => db });
stub("../../../../lib/api/current-tenant", {
  currentTenant: async () => ({
    ok: true,
    tenantId: "tenant",
    userId: "me",
    userEmail: "me@example.com",
  }),
});
stub("../../../../lib/api/background-runs-reconcile", {
  ACTIVE_RUN_STATUSES: ["queued", "running", "waiting_approval"],
  reconcileActiveRunsAgainstRuntime: async (rows: unknown[]) => rows,
});

const routePromise = import("./route");

async function get(query: string) {
  const { GET } = await routePromise;
  return GET(new NextRequest(`http://localhost/api/chat/sessions${query}`));
}

function sessionFilters() {
  return calls.filter((c) => c.table === "chat_sessions" && c.op === "eq");
}

beforeEach(() => {
  calls = [];
});

test("without agent, the list spans every agent", async () => {
  const res = await get("?limit=100");
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.sessions.length, 1);
  assert.equal(calls.some((c) => c.table === "agents"), false);
  assert.equal(
    sessionFilters().some((c) => c.args[0] === "agent_id"),
    false,
  );
});

test("agent=<slug> lists only that agent's threads", async () => {
  const res = await get("?agent=fiona&before=2026-11-25T00:00:00.000Z&limit=1");
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(
    sessionFilters().find((c) => c.args[0] === "agent_id")?.args,
    ["agent_id", "agent-fiona"],
  );
  assert.equal(body.sessions.length, 1);
  // A full page of one: there may be more.
  assert.equal(body.hasMore, true);
});

test("an agent this agent computer doesn't have has no threads", async () => {
  const res = await get("?agent=nobody&limit=1");
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { sessions: [], hasMore: false });
  assert.equal(calls.some((c) => c.table === "chat_sessions"), false);
});

test("a malformed agent slug is refused", async () => {
  const res = await get("?agent=%2C%28evil%29");
  assert.equal(res.status, 400);
  assert.equal(calls.length, 0);
});
