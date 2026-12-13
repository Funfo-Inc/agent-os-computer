import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { database, initial } from "./__fixtures__/database";
import { agentManagerSlug, projectManagerSlug } from "@/lib/mastra/agent-slugs";
import { ONBOARDING_TABLE_ID } from "./types";

const require = createRequire(import.meta.url);
const guard = require.resolve("server-only");
require.cache[guard] = {
  id: guard,
  filename: guard,
  loaded: true,
  exports: {},
  children: [],
  paths: [],
} as unknown as NodeModule;

async function fixture() {
  const { ensureMemberOnboarding } = await import("./setup");
  const state = {
    ...initial(),
    setup_state: "pending" as const,
    office_agent_slug: null,
    agent_manager_slug: null,
    project_manager_slug: null,
    table_id: null,
  };
  const db = database(state);
  const slugs = [
    agentManagerSlug(state.user_id),
    projectManagerSlug(state.user_id),
  ];
  db.tables.agents = slugs.map((slug) => ({
    id: slug,
    tenant_id: state.tenant_id,
    owner_user_id: state.user_id,
    run_visibility: "private",
    status: "active",
    slug,
  }));
  let seedCalls = 0;
  let managerCalls = 0;
  let failure = false;
  let stealLease = false;
  let sharedManager = false;
  const input = {
    tenantId: state.tenant_id,
    userId: state.user_id,
    locale: state.locale,
  };
  const dependencies = {
    admin: () => db.admin,
    ensureManagers: async (
      _tenant: string,
      _user: string,
      _locale: string,
      options: { createMissingOnly?: boolean },
    ) => {
      managerCalls++;
      assert.equal(options.createMissingOnly, true);
      if (sharedManager) throw new Error("personal_managers_required");
      return slugs.map((slug) => ({
        slug,
        name: "Customized manager",
        model: "existing",
        instructions: "Existing instructions",
      }));
    },
    ensureTopic: async () => ({ id: "topic" }),
    seedProject: async (seed: { renewLease: () => Promise<void> }) => {
      seedCalls++;
      if (failure) {
        failure = false;
        throw new Error("private provider stack trace");
      }
      if (stealLease)
        db.tables.member_onboardings[0]!.lease_token = "new-worker";
      await seed.renewLease();
      return ONBOARDING_TABLE_ID;
    },
    groupSnapshot: async () =>
      new Map(slugs.map((slug) => [slug, [db.row().channel_id!]])),
    runtimeFetch: async () => ({ response: Response.json({ ok: true }) }),
  } as unknown as NonNullable<Parameters<typeof ensureMemberOnboarding>[1]>;
  return {
    db,
    ensure: () => ensureMemberOnboarding(input, dependencies),
    failNextSeed: () => {
      failure = true;
    },
    stealLease: () => {
      stealLease = true;
    },
    shareManager: () => {
      sharedManager = true;
    },
    get seedCalls() {
      return seedCalls;
    },
    get managerCalls() {
      return managerCalls;
    },
  };
}

test("setup resumes an interrupted kit with the same identities, roster and one welcome", async () => {
  const f = await fixture();
  f.failNextSeed();
  const failed = await f.ensure();
  assert.equal(failed.setup_state, "error");
  assert.equal(failed.error_code, "onboarding_setup_failed");
  f.db.tables.member_onboardings[0]!.step = "dismissed";
  const ready = await f.ensure();
  assert.equal(ready.setup_state, "ready");
  assert.equal(
    ready.step,
    "dismissed",
    "explicit resume repairs resources without reopening a closed tour",
  );
  assert.equal(ready.channel_id, failed.channel_id);
  assert.equal(ready.project_id, failed.project_id);
  await f.ensure();
  assert.equal(f.seedCalls, 2);
  assert.equal(f.db.tables.feed_channels.length, 1);
  assert.equal(f.db.tables.task_projects.length, 1);
  assert.equal(f.db.tables.feed_channel_members.length, 3);
  assert.equal(f.db.tables.project_members.length, 3);
  assert.equal(f.db.tables.feed_messages.length, 1);
  assert.deepEqual(
    f.db.tables.project_members.map((member) => member.role).sort(),
    ["contributor", "owner", "viewer"],
  );
});

test("overlapping ensure requests yield to the durable setup lease", async () => {
  const f = await fixture();
  await Promise.all([f.ensure(), f.ensure()]);
  assert.equal(f.managerCalls, 1);
  assert.equal(f.seedCalls, 1);
  assert.equal(f.db.row().setup_state, "ready");
  assert.equal(f.db.tables.feed_messages.length, 1);
});

test("an expired worker cannot finish or overwrite its successor's state", async () => {
  const f = await fixture();
  f.stealLease();
  const result = await f.ensure();
  assert.equal(result.setup_state, "preparing");
  assert.equal(result.lease_token, "new-worker");
  assert.equal(f.db.tables.feed_messages.length, 0);
});

test("private manager preflight failures produce an actionable code before resources", async () => {
  const f = await fixture();
  f.shareManager();
  const result = await f.ensure();
  assert.equal(result.error_code, "personal_managers_required");
  assert.equal(f.seedCalls, 0);
  assert.equal(f.db.tables.feed_channel_members?.length ?? 0, 0);
});
