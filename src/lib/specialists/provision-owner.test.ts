import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { beforeEach, test } from "node:test";

const require = createRequire(import.meta.url);
function stub(path: string, exports: unknown) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports, children: [], paths: [] } as unknown as NodeModule;
}

// The agents row the database answers with for the instance's slug.
let row: { id: string; owner_user_id: string | null; status: string } | null;
let writes: string[];

// A PostgREST builder stand-in: every call chains; reads answer with `row`.
function builder(table: string): unknown {
  const answer = () => ({ data: table === "agents" ? row : null, error: null });
  const proxy: unknown = new Proxy(() => {}, {
    get(_target, prop) {
      if (prop === "then") return (resolve: (v: unknown) => void) => resolve({ data: row ? [row] : [], error: null });
      if (prop === "maybeSingle" || prop === "single") return async () => answer();
      if (prop === "update" || prop === "insert" || prop === "upsert" || prop === "delete") {
        return () => {
          writes.push(`${table}.${String(prop)}`);
          return proxy;
        };
      }
      return () => proxy;
    },
  });
  return proxy;
}

stub("server-only", {});
stub("../supabase/server", { supabaseAdmin: () => ({ from: (table: string) => builder(table) }) });
stub("../agents/ownership", {
  stampAgentOwnership: async (_t: string, slug: string, opts: { ownerUserId: string }) => {
    writes.push(`owner ${slug} -> ${opts.ownerUserId}`);
  },
  workspaceOwnerUserId: async () => "workspace-owner",
});
stub("../api/codex-agent-migration", { preferredSeedModel: async (_t: string, model: string) => model });
stub("../api/user-display-name", { ownerIdentity: async () => null });
stub("../mcp/catalog", { getMcpCatalogEntry: () => null });

const { seededSpecialistTemplates, specialistUserSlug } = require("./seed-agents") as typeof import("./seed-agents");
const template = seededSpecialistTemplates().find((t) => t.connections.length === 0)!;
const FIRST_OWNER = "user-first";
const slug = specialistUserSlug(template, FIRST_OWNER);

stub("../api/runtime-agents", {
  loadRuntimeAgents: async () => ({ ok: true, agents: [{ slug, mcp_client_ids: [], skill_names: [] }] }),
  saveRuntimeAgent: async (_t: string, agent: { slug: string }) => {
    writes.push(`save ${agent.slug}`);
    return { ok: true, agent: { ...agent } };
  },
  mirrorRuntimeAgents: async () => ({ ok: true }),
  createRuntimeMcpClient: async () => {
    throw new Error("not in this test");
  },
});

const { ensureSpecialistAgent } = require("./provision") as typeof import("./provision");
const { SpecialistOwnedElsewhereError } = require("./instance-owner") as typeof import("./instance-owner");

beforeEach(() => {
  writes = [];
});

test("Update on an instance handed to someone else changes nothing and keeps the new owner", async () => {
  row = { id: "agent-1", owner_user_id: "user-new-owner", status: "active" };
  await assert.rejects(
    ensureSpecialistAgent(template, "tenant", "en", { ownerUserId: FIRST_OWNER }),
    (err) => err instanceof SpecialistOwnedElsewhereError,
  );
  assert.deepEqual(writes, []);
});

test("Update on the caller's own instance still re-syncs it", async () => {
  row = { id: "agent-1", owner_user_id: FIRST_OWNER, status: "active" };
  await ensureSpecialistAgent(template, "tenant", "en", { ownerUserId: FIRST_OWNER });
  assert.ok(writes.includes(`save ${slug}`), writes.join(", "));
  assert.ok(writes.includes(`owner ${slug} -> ${FIRST_OWNER}`), writes.join(", "));
});
