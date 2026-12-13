import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

const require = createRequire(import.meta.url);
function mock(path: string, exports: object) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports, children: [], paths: [] } as unknown as NodeModule;
}
mock("server-only", {});

const SESSION = "11111111-1111-4111-8111-111111111111";
const queriedIds: string[][] = [];
mock("../supabase/server", {
  supabaseAdmin: () => ({
    from: (table: string) => {
      assert.equal(table, "chat_sessions");
      const query = {
        select: () => query,
        eq: () => query,
        in: async (column: string, ids: string[]) => {
          assert.equal(column, "id");
          queriedIds.push(ids);
          assert.deepEqual(ids, [SESSION], "one internal ID must not invalidate the whole user lookup");
          return { data: [{ id: SESSION, user_id: "alice" }], error: null };
        },
      };
      return query;
    },
  }),
});

test("internal traces do not poison conversation lookup or become broken conversation links", async () => {
  const { loadSessionLookup, normalizeTrace, normalizeSpan } = await import("./trace-normalize");
  const chat = { traceId: "chat", threadId: SESSION };
  const internal = { traceId: "internal", threadId: `agent-run-${SESSION}`, private: true };
  const lookup = await loadSessionLookup({
    tenantId: "tenant", currentUserId: "alice", currentUserEmail: "alice@example.com", spans: [internal, chat],
  });
  assert.deepEqual(queriedIds, [[SESSION]]);
  assert.equal(normalizeTrace(chat, lookup).userEmail, "alice@example.com");
  assert.equal(normalizeTrace(chat, lookup).sessionId, SESSION);
  assert.equal(normalizeTrace(internal, lookup).sessionId, null);
  assert.equal(normalizeSpan(internal, lookup).sessionId, null);

  queriedIds.length = 0;
  const empty = await loadSessionLookup({
    tenantId: "tenant", currentUserId: "alice", currentUserEmail: null, spans: [internal],
  });
  assert.equal(empty.size, 0);
  assert.deepEqual(queriedIds, [], "internal-only pages need no conversation lookup");
});

test("conversation links use routing metadata, never identifiers quoted inside payloads", async () => {
  const { normalizeTrace } = await import("./trace-normalize");
  for (const field of ["metadata", "attributes", "requestContext", "runtimeContext"]) {
    assert.equal(normalizeTrace({ [field]: { session_id: ` ${SESSION} ` } }, new Map()).sessionId, SESSION);
  }
  for (const field of ["input", "output", "error"]) {
    assert.equal(normalizeTrace({ [field]: { threadId: SESSION } }, new Map()).sessionId, null);
  }
  assert.equal(normalizeTrace({ threadId: `eval-${SESSION}`, metadata: { sessionId: SESSION } }, new Map()).sessionId, SESSION);
});
