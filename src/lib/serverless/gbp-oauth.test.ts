import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { before, test } from "node:test";

// The Business Profile sign-in asks Google for Business Profile alone. Its
// client shares the verified Cloud project with Gina's and YouTube's, and
// Google counts grants per project, so asking for "everything already granted"
// would bring Drive and YouTube into Ray's sign-in, which Google refuses.

const require = createRequire(import.meta.url);
function stub(path: string, exports: unknown) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports, children: [], paths: [] } as unknown as NodeModule;
}

const upserts: Record<string, unknown>[] = [];
const db = {
  from(table: string) {
    assert.equal(table, "tenant_llm_oauth_creds");
    return {
      upsert: async (row: Record<string, unknown>) => {
        upserts.push(row);
        return { error: null };
      },
    };
  },
};

stub("server-only", {});
const configured = () =>
  new Proxy({}, { get: (_target, key) => (key === "then" ? undefined : key === "oauthCallbackOrigin" ? "https://www.agent-os.sh" : "test-value") });
stub("../../env", { serverEnv: configured, publicEnv: configured });
process.env.FUNFO_SECRET_ENCRYPTION_KEY ??= "gbp-oauth-test-key";
stub("../supabase/server", { supabaseAdmin: () => db });
stub("../agents/ownership", { isCurrentMember: async () => true });

let gbp: typeof import("./gbp-oauth");
before(async () => {
  gbp = await import("./gbp-oauth");
});

test("the sign-in asks for Business Profile only, never the project's earlier grants", async () => {
  const { authUrl } = await gbp.startGbpConnect({
    tenantId: "tenant-1",
    ownerUserId: "user-1",
    agentId: "agent-1",
    connectedBy: "user-1",
  });
  const params = new URL(authUrl).searchParams;
  assert.equal(params.get("scope"), "openid email https://www.googleapis.com/auth/business.manage");
  assert.equal(params.has("include_granted_scopes"), false);
  assert.equal(params.get("access_type"), "offline");
  assert.equal(params.get("prompt"), "consent");
  assert.equal(upserts.at(-1)?.agent_id, "agent-1");
});
