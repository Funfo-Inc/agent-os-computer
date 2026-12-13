import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { beforeEach, test } from "node:test";

const require = createRequire(import.meta.url);
function stub(path: string, exports: unknown) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports, children: [], paths: [] } as unknown as NodeModule;
}

const MEMBER = "user-member";
// The agents rows the database answers with, by slug.
let rows: Record<string, { owner_user_id: string | null; status: string }>;
let writes: string[];
let lookupFails = false;

// A PostgREST builder stand-in: `.eq("slug", x).maybeSingle()` answers with rows[x].
function builder(table: string): unknown {
  let slug: string | null = null;
  const proxy: unknown = new Proxy(() => {}, {
    get(_target, prop) {
      if (prop === "eq") {
        return (column: string, value: string) => {
          if (column === "slug") slug = value;
          return proxy;
        };
      }
      if (prop === "maybeSingle" || prop === "single") {
        return async () =>
          lookupFails
            ? { data: null, error: { message: "connection reset" } }
            : { data: table === "agents" && slug ? (rows[slug] ?? null) : null, error: null };
      }
      if (prop === "then") return (resolve: (v: unknown) => void) => resolve({ data: [], error: null });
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
stub("./ownership", {
  stampAgentOwnership: async (_t: string, slug: string, opts: { ownerUserId: string }) => {
    writes.push(`owner ${slug} -> ${opts.ownerUserId}`);
  },
});
stub("../api/codex-agent-migration", { seedModelProvider: async () => "openai" });
stub("../serverless/codex-oauth", { getCodexStatus: async () => null });
stub("../onboarding/ensure-skill", {
  ensureOnboardingSkill: async () => undefined,
  attachOnboardingSkillToAgent: async () => {
    throw new Error("not in this test");
  },
});

const { agentManagerSlug, projectManagerSlug } = require("../mastra/agent-slugs") as typeof import("../mastra/agent-slugs");
const AM = agentManagerSlug(MEMBER);
const PM = projectManagerSlug(MEMBER);

stub("../api/runtime-agents", {
  loadRuntimeAgents: async () => ({
    ok: true,
    agents: [
      { slug: AM, model: "gpt-x", status: "published" },
      { slug: PM, model: "gpt-x", status: "published" },
    ],
  }),
  saveRuntimeAgent: async (_t: string, agent: { slug: string }) => {
    writes.push(`save ${agent.slug}`);
    return { ok: true, agent: { ...agent } };
  },
  mirrorRuntimeAgents: async () => ({ ok: true }),
});

const { ensureMemberAgents } = require("./member-agents") as typeof import("./member-agents");

beforeEach(() => {
  writes = [];
  lookupFails = false;
});

test("a manager handed to someone else is neither rewritten nor taken back on a re-sync", async () => {
  rows = {
    [AM]: { owner_user_id: MEMBER, status: "active" },
    [PM]: { owner_user_id: "user-new-owner", status: "active" },
  };
  const saved = await ensureMemberAgents("tenant", MEMBER, "en");
  assert.deepEqual(saved.map((agent) => agent.slug), [AM]);
  assert.ok(writes.includes(`save ${AM}`), writes.join(", "));
  assert.equal(writes.some((write) => write.includes(PM)), false, writes.join(", "));
});

test("the member's own pair, and a manager nobody owns yet, are still re-synced", async () => {
  rows = {
    [AM]: { owner_user_id: MEMBER, status: "active" },
    [PM]: { owner_user_id: null, status: "active" },
  };
  const saved = await ensureMemberAgents("tenant", MEMBER, "en");
  assert.deepEqual(saved.map((agent) => agent.slug), [AM, PM]);
  assert.ok(writes.includes(`owner ${PM} -> ${MEMBER}`), writes.join(", "));
});

test("a failed owner lookup stops the re-sync rather than read as nobody's", async () => {
  rows = {};
  lookupFails = true;
  await assert.rejects(ensureMemberAgents("tenant", MEMBER, "en"), /could not check who owns/);
  assert.deepEqual(writes, []);
});
