import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const guard = require.resolve("server-only");
require.cache[guard] = { id: guard, filename: guard, loaded: true, exports: {}, children: [], paths: [] } as unknown as NodeModule;

function database(assigned: boolean) {
  return { from(table: string) {
    const result = { data: table === "task_tickets" ? { id: "task", created_by: "alice", assignee_user_id: "charlie" } : assigned ? { id: "assignment" } : null, error: null };
    const query = { select: () => query, eq: () => query, maybeSingle: async () => result };
    return query;
  } } as unknown as Parameters<typeof import("./access").canAccessTicket>[0]["admin"];
}

test("task content is limited to creators and explicitly assigned users for all roles", async () => {
  const { canAccessTicket } = await import("./access");
  for (const role of ["owner", "admin", "member"] as const) {
    const args = { admin: database(false), tenantId: "tenant", ticketId: "task", userId: "bob", role };
    assert.equal((await canAccessTicket(args)).allowed, false);
    assert.equal((await canAccessTicket({ ...args, userId: "alice" })).allowed, true);
    assert.equal((await canAccessTicket({ ...args, userId: "charlie" })).allowed, true);
    assert.equal((await canAccessTicket({ ...args, admin: database(true) })).allowed, true);
  }
});
