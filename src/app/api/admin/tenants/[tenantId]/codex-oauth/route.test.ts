import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { beforeEach, test } from "node:test";

const require = createRequire(import.meta.url);
function stub(path: string, exports: unknown) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports, children: [], paths: [] } as unknown as NodeModule;
}

let role: "owner" | "admin" | "member";
let embed: boolean;

const STATUS = { status: "active", accountEmail: "sam.owner@example.com", planType: "plus", error: null };

stub("server-only", {});
stub("../../../../../../lib/api/tenant-route-guard", {
  requireTenantMember: async () => ({ ok: true, role, userId: "u", isEmbedViewer: embed }),
  jsonError: (message: string, status: number) => Response.json({ error: message }, { status }),
  NO_STORE_HEADERS: { "Cache-Control": "no-store" },
});
stub("../../../../../../lib/serverless/codex-oauth", {
  getCodexStatus: async () => STATUS,
  checkCodexConnection: async () => ({ ...STATUS, checked: true, checkError: null }),
  startCodexConnect: async () => ({}),
  submitCodexCode: async () => ({}),
  connectCodexFromCli: async () => ({}),
  disconnectCodex: async () => ({}),
});
stub("../../../../../../lib/api/codex-agent-migration", { migrateWorkspaceAgentsToCodex: async () => ({}) });
stub("../../../../../../lib/api/codex-specialist-auto-enable", { planCodexSpecialistAutoEnable: async () => null });
stub("../../../../../../lib/supabase/server", { supabaseServer: async () => ({}) });
stub("../../../../../../lib/local/codex-cli", { codexCliAccount: async () => ({ available: true, email: "cli@example.com" }) });
stub("../../../../../../lib/local-edition", { isLocalEdition: () => false });

const route = require("./route") as typeof import("./route");
const params = { params: Promise.resolve({ tenantId: "t1" }) };
const get = async (query = "") =>
  (await route.GET(new Request(`http://localhost/api/admin/tenants/t1/codex-oauth${query}`), params)).json();

beforeEach(() => {
  role = "member";
  embed = false;
});

test("an owner or admin sees the plan's email whole", async () => {
  role = "admin";
  assert.equal((await get()).accountEmail, "sam.owner@example.com");
  role = "owner";
  assert.equal((await get("?verify=1")).accountEmail, "sam.owner@example.com");
});

test("a member sees it masked, and still sees that the plan is connected", async () => {
  const body = await get("?verify=1");
  assert.equal(body.accountEmail, "s***@example.com");
  assert.equal(body.status, "active");
});

test("an embed visitor does not see it at all", async () => {
  embed = true;
  const body = await get();
  assert.equal(body.accountEmail, null);
  assert.equal(body.status, "active");
});
