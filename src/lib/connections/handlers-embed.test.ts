import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { beforeEach, test } from "node:test";

// What an embed visitor reaches through the connection lanes: the private copy
// they own, and nothing else (docs/embed-team.md).

const require = createRequire(import.meta.url);
function stub(path: string, exports: unknown) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports, children: [], paths: [] } as unknown as NodeModule;
}

const VISITOR = "embed-visitor";
const SOMEONE_ELSE = "team-member";

let isEmbedViewer: boolean;
let agentRow: { id: string; slug: string; owner_user_id: string; run_visibility: "public" | "private" };
let statusReads: string[];
let connectStarts: string[];

stub("server-only", {});
stub("../api/tenant-route-guard", {
  requireTenantMember: async () => ({ ok: true, role: "member", userId: VISITOR, isEmbedViewer }),
  jsonError: (message: string, status: number) => Response.json({ error: message }, { status }),
  NO_STORE_HEADERS: { "Cache-Control": "no-store" },
});
stub("../supabase/server", {
  supabaseAdmin: () => ({
    from: () => {
      const chain: Record<string, unknown> = {};
      for (const m of ["select", "eq", "neq", "or", "in", "limit", "order"]) chain[m] = () => chain;
      chain.maybeSingle = async () => ({ data: { ...agentRow, model: "openai/x" }, error: null });
      return chain;
    },
  }),
  supabaseServer: async () => ({}),
});
stub("../serverless/gbp-oauth", {
  getGbpStatus: async (_tenantId: string, scope: { agentId?: string }) => {
    statusReads.push(scope.agentId ?? "no agent");
    return { connected: true, accountEmail: "owner@example.com" };
  },
  startGbpConnect: async (opts: { agentId?: string }) => {
    connectStarts.push(opts.agentId ?? "no agent");
    return { authUrl: "https://accounts.google.com/o/oauth2/v2/auth" };
  },
  disconnectGbp: async () => undefined,
});

const { connectionLaneRoute } = require("./handlers") as typeof import("./handlers");
const route = connectionLaneRoute("gbp");
const params = { params: Promise.resolve({ tenantId: "t1" }) };
const BASE = "http://localhost/api/admin/tenants/t1/gbp-oauth";

const getStatus = (agent?: string) => route.GET(new Request(agent ? `${BASE}?agent=${agent}` : BASE), params);
const startConnect = (agentSlug: string) =>
  route.POST(new Request(BASE, { method: "POST", body: JSON.stringify({ agentSlug }) }), params);

beforeEach(() => {
  isEmbedViewer = true;
  statusReads = [];
  connectStarts = [];
});

test("an embed visitor reads and connects the private copy they own", async () => {
  agentRow = { id: "copy-1", slug: "reviews-copy", owner_user_id: VISITOR, run_visibility: "private" };
  assert.equal((await getStatus("reviews-copy")).status, 200);
  assert.equal((await startConnect("reviews-copy")).status, 200);
  assert.deepEqual(statusReads, ["copy-1"]);
  assert.deepEqual(connectStarts, ["copy-1"]);
});

test("an embed visitor gets nothing about a shared agent they do not own", async () => {
  agentRow = { id: "shared-1", slug: "reviews", owner_user_id: SOMEONE_ELSE, run_visibility: "public" };
  const status = await getStatus("reviews");
  assert.equal(status.status, 404);
  assert.deepEqual(await status.json(), { error: "agent not found" });
  assert.equal((await startConnect("reviews")).status, 404);
  assert.deepEqual(statusReads, []);
  assert.deepEqual(connectStarts, []);
});

test("an embed visitor gets nothing from a request that names no agent", async () => {
  assert.equal((await getStatus()).status, 403);
  assert.deepEqual(statusReads, []);
});

test("a team member still sees a shared agent's connection", async () => {
  isEmbedViewer = false;
  agentRow = { id: "shared-1", slug: "reviews", owner_user_id: SOMEONE_ELSE, run_visibility: "public" };
  assert.equal((await getStatus("reviews")).status, 200);
  assert.deepEqual(statusReads, ["shared-1"]);
});
