import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

// `members` is marked `server-only`, which throws on import under
// `node --test`. Stub the guard the way the repo's other server-module tests
// do (see access.test.ts), then pull the module in dynamically.
const require = createRequire(import.meta.url);
const serverOnlyPath = require.resolve("server-only");
require.cache[serverOnlyPath] = {
  id: serverOnlyPath,
  filename: serverOnlyPath,
  loaded: true,
  exports: {},
  children: [],
  paths: [],
} as unknown as NodeModule;

async function loadMembers(): Promise<typeof import("./members")> {
  return await import("./members");
}

test("memberRefList keeps trimmed, non-empty strings", async () => {
  const { memberRefList } = await loadMembers();
  assert.deepEqual(memberRefList([" user-1 ", "agent-a"]), ["user-1", "agent-a"]);
  assert.deepEqual(memberRefList(["", "   "]), []);
  assert.deepEqual(memberRefList([1, null, { user: "x" }, "user-1"]), ["user-1"]);
});

test("memberRefList ignores anything that isn't a list", async () => {
  const { memberRefList } = await loadMembers();
  assert.deepEqual(memberRefList(undefined), []);
  assert.deepEqual(memberRefList("user-1"), []);
  assert.deepEqual(memberRefList({ 0: "user-1" }), []);
});

// The identity index is unique per (channel, kind, member), so a body that
// repeats a ref would fail the whole seed insert rather than one row.
test("memberRefList deduplicates repeated refs", async () => {
  const { memberRefList } = await loadMembers();
  assert.deepEqual(memberRefList(["user-1", "user-1", " user-1 "]), ["user-1"]);
});

test("initialFeedMemberRows seeds the creator as manager and picks as members", async () => {
  const { initialFeedMemberRows } = await loadMembers();
  const rows = initialFeedMemberRows({
    tenantId: "tenant-1",
    channelId: "channel-1",
    creatorUserId: "user-1",
    userIds: ["user-2"],
    agentSlugs: ["planner"],
  });
  assert.deepEqual(rows, [
    {
      tenant_id: "tenant-1",
      channel_id: "channel-1",
      member_kind: "user",
      user_id: "user-1",
      agent_slug: null,
      role: "manager",
    },
    {
      tenant_id: "tenant-1",
      channel_id: "channel-1",
      member_kind: "user",
      user_id: "user-2",
      agent_slug: null,
      role: "member",
    },
    {
      tenant_id: "tenant-1",
      channel_id: "channel-1",
      member_kind: "agent",
      user_id: null,
      agent_slug: "planner",
      role: "member",
    },
  ]);
});

// The creator is the manager row already — a duplicate would be rejected by
// feed_channel_members_identity_key and take the whole channel down with it.
test("initialFeedMemberRows never repeats the creator", async () => {
  const { initialFeedMemberRows } = await loadMembers();
  const rows = initialFeedMemberRows({
    tenantId: "tenant-1",
    channelId: "channel-1",
    creatorUserId: "user-1",
    userIds: ["user-1", "user-2"],
    agentSlugs: [],
  });
  assert.equal(rows.filter((row) => row.user_id === "user-1").length, 1);
  assert.equal(rows[0]?.role, "manager");
  assert.deepEqual(
    rows.map((row) => row.user_id),
    ["user-1", "user-2"],
  );
});

test("initialFeedMemberRows with no picks is the creator alone", async () => {
  const { initialFeedMemberRows } = await loadMembers();
  const rows = initialFeedMemberRows({
    tenantId: "tenant-1",
    channelId: "channel-1",
    creatorUserId: "user-1",
    userIds: [],
    agentSlugs: [],
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.role, "manager");
});

test("wouldStrandFeedChannel guards the last user-kind manager", async () => {
  const { wouldStrandFeedChannel } = await loadMembers();
  // The only manager walking out (or being demoted, or removed) strands it.
  assert.equal(wouldStrandFeedChannel(["user-1"], ["user-1"]), true);
  // Someone else stays behind.
  assert.equal(wouldStrandFeedChannel(["user-1", "user-2"], ["user-1"]), false);
  // A non-manager leaving changes nothing.
  assert.equal(wouldStrandFeedChannel(["user-1"], ["user-9"]), false);
  // Every manager at once is still a strand.
  assert.equal(wouldStrandFeedChannel(["user-1", "user-2"], ["user-1", "user-2"]), true);
});

// An agent manager can't add anyone back, so it never counts as the manager
// that keeps the channel governable — the query only selects user-kind rows,
// and a null user_id must not be mistaken for one.
test("wouldStrandFeedChannel ignores rows with no user id", async () => {
  const { wouldStrandFeedChannel } = await loadMembers();
  assert.equal(wouldStrandFeedChannel([null], []), true);
  assert.equal(wouldStrandFeedChannel([], ["user-1"]), true);
  assert.equal(wouldStrandFeedChannel([null, "user-2"], ["user-1"]), false);
});

test("unknownFeedMemberRefs names refs that aren't agent computer members or live agents", async () => {
  const { unknownFeedMemberRefs } = await loadMembers();
  const admin = stubAdmin({
    tenant_members: [{ user_id: "user-2" }],
    agents: [
      { slug: "planner", status: "active" },
      { slug: "retired", status: "deleted" },
    ],
  });
  const unknown = await unknownFeedMemberRefs(admin, "tenant-1", {
    userIds: ["user-2", "stranger"],
    agentSlugs: ["planner", "retired", "ghost"],
  });
  assert.deepEqual(unknown, ["stranger", "retired", "ghost"]);
});

test("unknownFeedMemberRefs with nothing to check queries nothing", async () => {
  const { unknownFeedMemberRefs } = await loadMembers();
  const admin = stubAdmin({ tenant_members: [], agents: [] });
  const unknown = await unknownFeedMemberRefs(admin, "tenant-1", {
    userIds: [],
    agentSlugs: [],
  });
  assert.deepEqual(unknown, []);
  assert.deepEqual(admin.queriedTables, []);
});

// Only an agent every member can use belongs in a group: a private one would
// be a member nobody but its owner could mention.
test("publicAgentSlugs keeps live agents shared with everyone, nothing else", async () => {
  const { publicAgentSlugs } = await loadMembers();
  const admin = stubAdmin({
    agents: [
      { slug: "planner", status: "active", run_visibility: "public" },
      { slug: "mine", status: "active", run_visibility: "private" },
      { slug: "ops", status: "active", run_visibility: "admins" },
      { slug: "retired", status: "deleted", run_visibility: "public" },
    ],
  });
  const allowed = await publicAgentSlugs(admin, "tenant-1", ["planner", "mine", "ops", "retired"]);
  assert.deepEqual([...allowed], ["planner"]);
});

// Alice owns the agent and is not in this group, so it is there on grants alone.
test("without the owner in the group, sharing is checked for the entire audience", async () => {
  const { allowedGroupAgentSlugs, groupAgentSharingProblems } = await loadMembers();
  const agents = [
    { id: "a1", slug: "mine", name: "My assistant", status: "active", run_visibility: "private", owner_user_id: "alice" },
    { id: "a2", slug: "public", name: "Public", status: "active", run_visibility: "public", owner_user_id: null },
  ];
  const grants = [{ agent_id: "a1", user_id: "bob", role: "runner" }];
  const audience = { visibility: "members", humanUserIds: ["bob"] };
  const admin = stubAdmin({ agents, agent_members: grants });
  assert.deepEqual([...await allowedGroupAgentSlugs(admin, "tenant-1", ["mine", "public"], audience)], ["mine", "public"]);
  const missing = await groupAgentSharingProblems(admin, "tenant-1", ["mine", "public"], { ...audience, humanUserIds: ["bob", "carol"] });
  assert.deepEqual(missing, [{ id: "a1", slug: "mine", name: "My assistant", missingUserIds: ["carol"] }]);
  assert.deepEqual([...await allowedGroupAgentSlugs(stubAdmin({ agents, agent_members: [] }), "tenant-1", ["mine"], audience)], []);
  assert.deepEqual([...await allowedGroupAgentSlugs(stubAdmin({ agents, agent_members: [{ ...grants[0], role: "editor" }] }), "tenant-1", ["mine"], audience)], ["mine"]);
});

test("with the owner in the group, a private agent needs no grants and new people may join", async () => {
  const { allowedGroupAgentSlugs, groupAgentSharingProblems } = await loadMembers();
  const agents = [
    { id: "a1", slug: "mine", name: "My assistant", status: "active", run_visibility: "private", owner_user_id: "alice" },
  ];
  const admin = stubAdmin({ agents, agent_members: [], tenant_members: [{ user_id: "alice" }] });
  const audience = { visibility: "members", humanUserIds: ["alice", "bob"] };
  assert.deepEqual([...await allowedGroupAgentSlugs(admin, "tenant-1", ["mine"], audience)], ["mine"]);
  // Alice left the agent computer; her row in the group is still there.
  assert.deepEqual(
    [...await allowedGroupAgentSlugs(stubAdmin({ agents, agent_members: [], tenant_members: [] }), "tenant-1", ["mine"], audience)],
    [],
  );
  // Adding carol to a group that already holds the agent.
  assert.deepEqual(
    await groupAgentSharingProblems(admin, "tenant-1", ["mine"], { ...audience, humanUserIds: ["alice", "bob", "carol"] }),
    [],
  );
  // A public group still takes only agents shared with everyone.
  assert.deepEqual([...await allowedGroupAgentSlugs(admin, "tenant-1", ["mine"], { visibility: "public", humanUserIds: [] })], []);
});

test("only its owner may add a private agent the group could not already run", async () => {
  const { groupAgentSharingProblems } = await loadMembers();
  const agents = [
    { id: "a1", slug: "mine", name: "My assistant", status: "active", run_visibility: "private", owner_user_id: "alice" },
    { id: "a2", slug: "public", name: "Public", status: "active", run_visibility: "public", owner_user_id: null },
  ];
  const audience = { visibility: "members", humanUserIds: ["alice", "bob"] };
  const tenant_members = [{ user_id: "alice" }, { user_id: "bob" }];
  const admin = stubAdmin({ agents, agent_members: [], tenant_members });
  const adding = (userId: string) => ({ userId, slugs: ["mine", "public"] });
  assert.deepEqual(await groupAgentSharingProblems(admin, "tenant-1", ["mine", "public"], audience, adding("alice")), []);
  assert.deepEqual(
    await groupAgentSharingProblems(admin, "tenant-1", ["mine", "public"], audience, adding("bob")),
    [{ id: "a1", slug: "mine", name: "My assistant", missingUserIds: ["bob"] }],
  );
  // Bob holds a grant, so everyone here could already run it: he may add it.
  const shared = stubAdmin({ agents, tenant_members, agent_members: [{ agent_id: "a1", user_id: "bob", role: "runner" }] });
  assert.deepEqual(await groupAgentSharingProblems(shared, "tenant-1", ["mine"], audience, adding("bob")), []);
  // An agent already on the roster is not being added: it only has to still fit.
  assert.deepEqual(
    await groupAgentSharingProblems(admin, "tenant-1", ["mine", "public"], audience, { userId: "bob", slugs: ["public"] }),
    [],
  );
});

// A public group's people are the whole workspace, so it seeds agents only —
// no creator row, and a stray user pick is ignored rather than inserted.
test("initialFeedMemberRows seeds a public group with its picked agents alone", async () => {
  const { initialFeedMemberRows } = await loadMembers();
  const rows = initialFeedMemberRows({
    tenantId: "tenant-1",
    channelId: "channel-1",
    creatorUserId: null,
    userIds: ["user-2"],
    agentSlugs: ["planner"],
  });
  assert.deepEqual(
    rows.map((row) => [row.member_kind, row.user_id ?? row.agent_slug, row.role]),
    [["agent", "planner", "member"]],
  );
});

// The identity index is unique per (channel, kind, member).
test("initialFeedMemberRows seeds a repeated agent slug once", async () => {
  const { initialFeedMemberRows } = await loadMembers();
  const rows = initialFeedMemberRows({
    tenantId: "tenant-1",
    channelId: "channel-1",
    creatorUserId: "user-1",
    userIds: [],
    agentSlugs: ["planner", "planner"],
  });
  assert.deepEqual(
    rows.filter((row) => row.member_kind === "agent").map((row) => row.agent_slug),
    ["planner"],
  );
});

/**
 * The slice of the Supabase builder the module uses: `.from(table).select().
 * eq().in()`, awaited for `{ data }`. Rows come back filtered by the `in`
 * list, the way PostgREST would answer.
 */
function stubAdmin(tables: Record<string, Record<string, unknown>[]>) {
  const queriedTables: string[] = [];
  const admin = {
    queriedTables,
    from(table: string) {
      queriedTables.push(table);
      const rows = tables[table] ?? [];
      const builder = {
        select: () => builder,
        eq: () => builder,
        in: (column: string, values: string[]) =>
          Promise.resolve({
            data: rows.filter((row) => values.includes(row[column] as string)),
          }),
      };
      return builder;
    },
  };
  return admin as unknown as Parameters<
    Awaited<ReturnType<typeof loadMembers>>["unknownFeedMemberRefs"]
  >[0] & { queriedTables: string[] };
}
