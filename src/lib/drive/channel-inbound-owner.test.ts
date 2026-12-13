import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, it } from "node:test";

// Who owns a channel file's Drive copy, against a stand-in database.
const require = createRequire(import.meta.url);
function stub(path: string, exports: unknown) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports, children: [], paths: [] } as unknown as NodeModule;
}
stub("server-only", {});

for (const [key, value] of Object.entries({
  RUNTIME_GATEWAY_SECRET: "test-secret",
  NEXT_PUBLIC_SUPABASE_URL: "https://test.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key",
  R2_ACCOUNT_ID: "test",
  R2_ACCESS_KEY_ID: "test",
  R2_SECRET_ACCESS_KEY: "test",
  R2_BUCKET: "test",
  OPENAI_API_KEY: "test",
})) {
  process.env[key] ||= value;
}

type Row = Record<string, unknown>;
const tables: Record<string, Row[]> = {};
const db = {
  from(table: string) {
    let matches = [...(tables[table] ?? [])];
    const query = {
      select: () => query,
      limit: () => query,
      order: (key: string) => {
        matches.sort((a, b) => String(a[key]).localeCompare(String(b[key])));
        return query;
      },
      eq: (key: string, value: unknown) => {
        matches = matches.filter((row) => row[key] === value);
        return query;
      },
      maybeSingle: async () => ({ data: matches[0] ?? null, error: null }),
    };
    return query;
  },
};
stub("../supabase/server", { supabaseAdmin: () => db });

function seed(input: { agentOwner: string | null; lineLinks?: Row[]; members?: Row[] }) {
  tables.agents = [{ tenant_id: "t", slug: "sales", id: "agent-1", owner_user_id: input.agentOwner }];
  tables.line_user_links = input.lineLinks ?? [];
  tables.tenant_members = input.members ?? [
    { tenant_id: "t", user_id: "computer-owner", role: "owner", created_at: "2026-01-01" },
    { tenant_id: "t", user_id: "late-owner", role: "owner", created_at: "2026-06-01" },
    { tenant_id: "t", user_id: "agent-owner", role: "member", created_at: "2026-02-01" },
    { tenant_id: "t", user_id: "line-member", role: "member", created_at: "2026-03-01" },
  ];
}

const LARK = { tenantId: "t", agentSlug: "sales", channel: "lark" as const, lineUserId: null };

describe("resolveChannelMediaOwner", () => {
  it("files what anyone sends an agent under the agent's owner, not the agent computer's", async () => {
    const { resolveChannelMediaOwner } = await import("./channel-inbound");
    seed({ agentOwner: "agent-owner" });
    assert.deepEqual(await resolveChannelMediaOwner(LARK), { ownerUserId: "agent-owner", agentId: "agent-1" });
  });

  it("files a paired LINE member's own file under them", async () => {
    const { resolveChannelMediaOwner } = await import("./channel-inbound");
    seed({
      agentOwner: "agent-owner",
      lineLinks: [{ tenant_id: "t", agent_slug: "sales", line_user_id: "U1", user_id: "line-member" }],
    });
    const paired = await resolveChannelMediaOwner({ ...LARK, channel: "line", lineUserId: "U1" });
    assert.equal(paired.ownerUserId, "line-member");
    const stranger = await resolveChannelMediaOwner({ ...LARK, channel: "line", lineUserId: "U2" });
    assert.equal(stranger.ownerUserId, "agent-owner", "an unpaired LINE visitor's file is the agent owner's");
  });

  it("passes over a paired LINE sender or an agent owner who has left the agent computer", async () => {
    const { resolveChannelMediaOwner } = await import("./channel-inbound");
    seed({
      agentOwner: "gone",
      lineLinks: [{ tenant_id: "t", agent_slug: "sales", line_user_id: "U1", user_id: "also-gone" }],
    });
    const result = await resolveChannelMediaOwner({ ...LARK, channel: "line", lineUserId: "U1" });
    assert.equal(result.ownerUserId, "computer-owner", "the earliest owner of the agent computer");
  });

  it("files under the agent computer's owner only for an agent with no owner, or none found", async () => {
    const { resolveChannelMediaOwner } = await import("./channel-inbound");
    seed({ agentOwner: null });
    assert.deepEqual(await resolveChannelMediaOwner(LARK), { ownerUserId: "computer-owner", agentId: "agent-1" });
    assert.deepEqual(await resolveChannelMediaOwner({ ...LARK, agentSlug: "deleted" }), {
      ownerUserId: "computer-owner",
      agentId: null,
    });
  });
});
