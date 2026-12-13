import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { beforeEach, test } from "node:test";

// Lark and Reviews seed their agent with their own code, not
// `ensureSpecialistAgent`, so the hand-over rule is checked here for both.

const require = createRequire(import.meta.url);
function stub(path: string, exports: unknown) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports, children: [], paths: [] } as unknown as NodeModule;
}

const FIRST_OWNER = "user-first";
const { shortUserHash } = require("../mastra/agent-slugs") as typeof import("../mastra/agent-slugs");
const larkSlug = `lark-${shortUserHash(FIRST_OWNER)}`;
const reviewsSlug = `reviews-${shortUserHash(FIRST_OWNER)}`;

// Who the database says owns the two instances, or the error it answers with.
let ownerInDatabase: string;
let lookupError: { message: string } | null;
let writes: string[];

function agentsRow() {
  const proxy: unknown = new Proxy(() => {}, {
    get(_target, prop) {
      if (prop === "maybeSingle") {
        // On a failed query supabase-js answers no row, with the error beside it.
        if (lookupError) return async () => ({ data: null, error: lookupError });
        return async () => ({ data: { owner_user_id: ownerInDatabase, status: "active" }, error: null });
      }
      return () => proxy;
    },
  });
  return proxy;
}

stub("server-only", {});
stub("../supabase/server", { supabaseAdmin: () => ({ from: () => agentsRow() }) });
stub("../agents/ownership", {
  stampAgentOwnership: async (_t: string, slug: string, opts: { ownerUserId?: string }) => {
    writes.push(`owner ${slug} -> ${opts.ownerUserId}`);
  },
  workspaceOwnerUserId: async () => "workspace-owner",
});
stub("./codex-agent-migration", { preferredSeedModel: async (_t: string, model: string) => model });
stub("./runtime-agents", {
  loadRuntimeAgents: async () => ({
    ok: true,
    agents: [
      { slug: larkSlug, name: "Renamed by its owner", skill_names: [], mcp_client_ids: [] },
      { slug: reviewsSlug, name: "Renamed by its owner", skill_names: [], mcp_client_ids: [] },
    ],
  }),
  saveRuntimeAgent: async (_t: string, agent: { slug: string }, method: string) => {
    writes.push(`${method} ${agent.slug}`);
    return { ok: true, agent: { ...agent } };
  },
  mirrorRuntimeAgents: async () => ({ ok: true }),
});
stub("../runtime/client", {
  tenantRuntimeApi: async (_t: string, path: string) => {
    writes.push(`runtime ${path}`);
    return { imported: ["lark-im"], skipped: [], errors: [] };
  },
});
stub("../specialists/provision", { stampSpecialistProvenance: async () => undefined });
stub("../specialists/templates", { getSpecialistTemplate: () => null });

const { installLarkCliPostInstall } = require("./runtime-tools-lark") as typeof import("./runtime-tools-lark");
const { installGbpPostInstall } = require("./runtime-tools-gbp") as typeof import("./runtime-tools-gbp");
const { SpecialistOwnedElsewhereError } = require("../specialists/instance-owner") as typeof import("../specialists/instance-owner");

// What the reinstall and install routes pass: the caller as the owner.
const context = {
  tenantId: "tenant",
  runtimeLabel: "tenant",
  tool: {},
  onStage: () => undefined,
  createAgent: true,
  upgradePlan: false,
  locale: "en",
  ownerUserId: FIRST_OWNER,
} as never;

beforeEach(() => {
  writes = [];
  lookupError = null;
});

test("Lark: the first owner's Update after a hand-over changes nothing", async () => {
  ownerInDatabase = "user-new-owner";
  await assert.rejects(installLarkCliPostInstall(context), (err) => err instanceof SpecialistOwnedElsewhereError);
  // Not even the skill import, which comes before the agent.
  assert.deepEqual(writes, []);
});

test("Reviews: the first owner's Update after a hand-over changes nothing", async () => {
  ownerInDatabase = "user-new-owner";
  await assert.rejects(installGbpPostInstall(context), (err) => err instanceof SpecialistOwnedElsewhereError);
  assert.deepEqual(writes, []);
});

test("Lark and Reviews: Update on the caller's own agent still re-syncs it", async () => {
  ownerInDatabase = FIRST_OWNER;
  await installLarkCliPostInstall(context);
  await installGbpPostInstall(context);
  assert.deepEqual(writes, [
    "runtime /admin/skills/import",
    `PATCH ${larkSlug}`,
    `owner ${larkSlug} -> ${FIRST_OWNER}`,
    `PATCH ${reviewsSlug}`,
    `owner ${reviewsSlug} -> ${FIRST_OWNER}`,
  ]);
});

test("when the owner cannot be looked up, nothing is written", async () => {
  // "No row" used to read as "nobody else's", so a database error let the
  // re-sync go ahead on an agent that belongs to someone else.
  ownerInDatabase = "user-new-owner";
  lookupError = { message: "upstream connect error" };
  await assert.rejects(installLarkCliPostInstall(context), /could not check who owns/);
  await assert.rejects(installGbpPostInstall(context), /could not check who owns/);
  assert.deepEqual(writes, []);
});
