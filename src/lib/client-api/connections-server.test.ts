import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { before, beforeEach, test } from "node:test";

const require = createRequire(import.meta.url);
function stub(path: string, exports: unknown) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports, children: [], paths: [] } as unknown as NodeModule;
}

type Row = Record<string, unknown>;
let tables: Record<string, Row[]> = {};
let tableError: Record<string, string> = {};
let selected: { table: string; columns: string }[] = [];

/** A small stand-in for the Supabase query builder: the filters this module uses. */
const admin = {
  from(table: string) {
    const filters: ((row: Row) => boolean)[] = [];
    const rows = () => (tables[table] ?? []).filter((row) => filters.every((f) => f(row)));
    const answer = () => (tableError[table] ? { data: null, error: { message: tableError[table] } } : null);
    const query = {
      select: (columns: string) => { selected.push({ table, columns }); return query; },
      eq: (key: string, value: unknown) => { filters.push((row) => row[key] === value); return query; },
      in: (key: string, values: unknown[]) => { filters.push((row) => values.includes(row[key])); return query; },
      maybeSingle: async () => answer() ?? { data: rows()[0] ?? null, error: null },
      then: (resolve: (value: unknown) => unknown) => resolve(answer() ?? { data: rows(), error: null }),
    };
    return query;
  },
} as never;

class RuntimeHttpError extends Error {
  constructor(readonly status: number) {
    super(`agent computer answered ${status}`);
  }
}

type Status = Record<string, unknown>;
/** What each service says for each agent, or the error its read throws. */
let says: Record<string, Record<string, Status | Error>> = {};
let asked: string[] = [];
let askedAs: { userId: string; canManage: boolean }[] = [];
let claimsAsked: (readonly string[] | undefined)[] = [];

stub("server-only", {});
stub("../runtime/client", { RuntimeHttpError });
stub("../mcp/connection-account", {
  connectedAccountLabel: (stored: { account?: string } | null, claims?: readonly string[]) => {
    claimsAsked.push(claims);
    return stored?.account ?? null;
  },
});
stub("../connections/handlers", {
  connectionLaneHandler: (lane: string) => ({
    status: async (context: { agent: { slug: string }; userId: string; canManage: boolean }) => {
      asked.push(`${lane}:${context.agent.slug}`);
      askedAs.push({ userId: context.userId, canManage: context.canManage });
      const answer = says[lane]?.[context.agent.slug];
      if (answer instanceof Error) throw answer;
      return answer ?? { status: "disconnected" };
    },
  }),
});

let connections: typeof import("./connections");
before(async () => { connections = await import("./connections"); });

const TENANT = "11111111-2222-4333-8444-555555555555";

type TestAgent = Parameters<typeof connections.loadAgentConnections>[2][number];
function agent(slug: string, overrides: Partial<TestAgent> = {}): TestAgent {
  return {
    id: `id-${slug}`,
    slug,
    owner_user_id: "owner-1",
    run_visibility: "public",
    template_id: null,
    cloned_from_agent_id: null,
    model: "openai/gpt-6.1",
    tool_names: [],
    mcp_client_ids: [],
    ...overrides,
  };
}

const load = async (agents: TestAgent[]) => connections.loadAgentConnections(admin, TENANT, agents);
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

beforeEach(() => {
  tables = { workspace_runtimes: [{ tenant_id: TENANT, sleeping: false, last_active_at: minutesAgo(1) }], agent_mcp_servers: [] };
  tableError = {};
  selected = [];
  says = {};
  asked = [];
  askedAs = [];
  claimsAsked = [];
  connections.forgetComputerAnswers();
});

test("an agent's accounts say whether each is connected, and as whom", async () => {
  says = {
    gws: { sam: { status: "active", accountEmail: "taro@example.com", source: "agent" } },
    x: { sam: { status: "disconnected", source: null } },
  };
  const found = await load([agent("sam", { tool_names: ["gws_read", "x_post"] })]);
  assert.deepEqual(found.get("id-sam"), [
    { service: "gws", label: "Google Workspace", type: "account", status: "connected", account: "taro@example.com" },
    { service: "x", label: "X", type: "account", status: "not_connected", account: null },
  ]);
});

test("nobody asks: the asker is no member, so no member's own account is read", async () => {
  await load([agent("sam", { tool_names: ["gws_read"] })]);
  assert.deepEqual(askedAs, [{ userId: "00000000-0000-0000-0000-000000000000", canManage: false }]);
});

test("an agent that needs no account has an empty list, and nothing is read for it", async () => {
  const found = await load([agent("dana", { tool_names: ["diagram_render"] })]);
  assert.deepEqual(found.get("id-dana"), []);
  assert.deepEqual(asked, []);
  assert.deepEqual(selected, []);
});

test("an answer about a member's own account still does not make the agent connected", async () => {
  says = { gws: { sam: { status: "active", accountEmail: "owner@example.com", source: "member" } } };
  const found = await load([agent("sam", { tool_names: ["gws_read"] })]);
  assert.deepEqual(found.get("id-sam")?.[0], {
    service: "gws",
    label: "Google Workspace",
    type: "account",
    status: "not_connected",
    account: null,
  });
});

test("a service that works only for a member is unavailable, and is never read", async () => {
  says = {
    slack: { a1: { status: "active", userName: "Mei Tanaka", teamName: "Acme" } },
    "funfo-pos": { a1: { status: "active", orgId: "org_42" } },
  };
  const found = await load([agent("a1", { tool_names: ["slack_send", "funfo_pos_sales"] })]);
  assert.deepEqual(asked, []);
  assert.deepEqual(found.get("id-a1")?.map((c) => [c.service, c.status, c.account]), [
    ["funfo-pos", "unavailable", null],
    ["slack", "unavailable", null],
  ]);
  // Not even the agent computer's state.
  assert.deepEqual(selected, []);
});

test("a sleeping agent computer is never asked: its own sign-ins are unknown, ours are still read", async () => {
  tables.workspace_runtimes = [{ tenant_id: TENANT, sleeping: true, last_active_at: minutesAgo(90) }];
  says = {
    gws: { sam: { status: "active", accountEmail: "taro@example.com", source: "agent" } },
    x: { sam: { status: "active", accountHandle: "@brand", source: "agent" } },
    lark: { leo: { stage: "ready", app: "Leo Bot" } },
  };
  const found = await load([
    agent("sam", { tool_names: ["gws_read", "x_post"] }),
    agent("leo", { tool_names: ["lark_auth_setup"] }),
  ]);
  assert.deepEqual(asked, ["gws:sam"]);
  assert.deepEqual(found.get("id-sam")?.map((c) => [c.service, c.status, c.account]), [
    ["gws", "connected", "taro@example.com"],
    ["x", "unknown", null],
  ]);
  assert.deepEqual(found.get("id-leo")?.map((c) => [c.service, c.status]), [["lark", "unknown"]]);
});

test("a sleeping mark with activity in the last minutes may be out of date: the agent computer is asked", async () => {
  tables.workspace_runtimes = [{ tenant_id: TENANT, sleeping: true, last_active_at: minutesAgo(2) }];
  says = { x: { xavi: { status: "active", accountHandle: "@brand", source: "agent" } } };
  const found = await load([agent("xavi", { tool_names: ["x_post"] })]);
  assert.deepEqual(asked, ["x:xavi"]);
  assert.equal(found.get("id-xavi")?.[0]?.account, "@brand");
});

test("an agent computer with no record of its state, or one that cannot be read, is not asked", async () => {
  tables.workspace_runtimes = [];
  await load([agent("xavi", { tool_names: ["x_post"] })]);
  tables.workspace_runtimes = [{ tenant_id: TENANT, sleeping: false, last_active_at: minutesAgo(1) }];
  tableError.workspace_runtimes = "connection reset";
  const found = await load([agent("xavi", { tool_names: ["x_post"] })]);
  assert.deepEqual(asked, []);
  assert.equal(found.get("id-xavi")?.[0]?.status, "unknown");
});

test("when the first read finds the agent computer not answering, the rest are not sent", async () => {
  // Our record says awake, and it is not: each further read would cost a request to its provider.
  says = { x: { a1: new RuntimeHttpError(503), a2: { status: "active", accountHandle: "@two" }, a3: { status: "active" } } };
  const found = await load([
    agent("a1", { tool_names: ["x_post"] }),
    agent("a2", { tool_names: ["x_post"] }),
    agent("a3", { tool_names: ["x_post"] }),
  ]);
  assert.deepEqual(asked, ["x:a1"]);
  for (const id of ["id-a1", "id-a2", "id-a3"]) assert.equal(found.get(id)?.[0]?.status, "unknown");
});

test("a request that never reached the agent computer stops the reads too", async () => {
  says = { x: { a1: new Error("fetch failed"), a2: { status: "active" } } };
  await load([agent("a1", { tool_names: ["x_post"] }), agent("a2", { tool_names: ["x_post"] })]);
  assert.deepEqual(asked, ["x:a1"]);
});

test("the agent computer's own error on one service leaves that one unknown and the others read", async () => {
  for (const status of [404, 500]) {
    asked = [];
    connections.forgetComputerAnswers();
    says = {
      x: { a1: new RuntimeHttpError(status) },
      exa: { a1: { status: "active", source: "workspace" } },
    };
    const found = await load([agent("a1", { tool_names: ["x_post", "exa_get_contents"] })]);
    assert.deepEqual([...asked].sort(), ["exa:a1", "x:a1"], String(status));
    assert.deepEqual(found.get("id-a1")?.map((c) => [c.service, c.status]), [
      ["exa", "connected"],
      ["x", "unknown"],
    ]);
  }
});

test("Lark is read after the others, so a slow one never stands in front of them", async () => {
  says = { lark: { leo: { stage: "login", app: "Leo Bot (cli_a1)" } }, x: { xavi: { status: "active", accountHandle: "@brand" } } };
  const found = await load([agent("leo", { tool_names: ["lark_auth_setup"] }), agent("xavi", { tool_names: ["x_post"] })]);
  assert.deepEqual(asked, ["x:xavi", "lark:leo"]);
  assert.deepEqual(found.get("id-leo")?.[0], {
    service: "lark",
    label: "Lark",
    type: "account",
    status: "connected",
    account: "Leo Bot (cli_a1)",
  });
});

test("an answer from the agent computer is reused for a minute; a failed read is asked again", async () => {
  says = { x: { ok: { status: "active", accountHandle: "@brand" }, bad: new RuntimeHttpError(500) }, gws: { ok: { status: "disconnected" } } };
  const agents = [agent("ok", { tool_names: ["x_post", "gws_read"] }), agent("bad", { tool_names: ["x_post"] })];
  await load(agents);
  asked = [];
  selected = [];
  const again = await load(agents);
  // Ours is read every time; the agent computer only for what it did not answer.
  assert.deepEqual([...asked].sort(), ["gws:ok", "x:bad"]);
  assert.equal(again.get("id-ok")?.find((c) => c.service === "x")?.account, "@brand");
  // With everything of an agent computer answered from memory, its state is not read either.
  asked = [];
  selected = [];
  await load([agent("ok", { tool_names: ["x_post"] })]);
  assert.deepEqual(asked, []);
  assert.deepEqual(selected, []);
});

test("a failing read of a service kept with us is unknown for that agent only", async () => {
  says = {
    gws: { a1: new Error("database timeout"), a2: { status: "active", accountEmail: "taro@example.com", source: "agent" } },
  };
  const found = await load([agent("a1", { tool_names: ["gws_read"] }), agent("a2", { tool_names: ["gws_read"] })]);
  assert.equal(found.get("id-a1")?.[0]?.status, "unknown");
  assert.equal(found.get("id-a2")?.[0]?.status, "connected");
});

const server = (overrides: Row): Row => ({
  id: "row",
  tenant_id: TENANT,
  lane: "runtime",
  runtime_mcp_client_id: "zapier",
  runtime_server_key: "zapier",
  name: "Zapier",
  oauth_status: "pending",
  agent_id: null,
  owner_user_id: null,
  oauth_data_enc: null,
  ...overrides,
});

test("a tool server is connected through the agent's own sign-in, and names its account", async () => {
  tables.agent_mcp_servers = [
    server({ id: "r1", agent_id: "id-zoe", oauth_status: "active", oauth_data_enc: { account: "taro@example.com" } }),
    // The owner's own sign-in from before agents had their own: nobody is behind a client's turn to use it.
    server({ id: "r2", owner_user_id: "owner-1", oauth_status: "active", oauth_data_enc: { account: "owner@example.com" } }),
    server({ id: "r3", agent_id: "id-broken", oauth_status: "error" }),
    // Another agent computer's.
    server({ id: "r4", tenant_id: "other", agent_id: "id-other", oauth_status: "active" }),
    // Not a tool server of an agent computer.
    server({ id: "r5", lane: "serverless", agent_id: "id-zoe", runtime_mcp_client_id: "sentry", oauth_status: "active" }),
  ];
  const found = await load([
    agent("zoe", { mcp_client_ids: ["zapier"] }),
    agent("copy", { mcp_client_ids: ["zapier"] }),
    agent("broken", { mcp_client_ids: ["zapier"] }),
    agent("gone", { mcp_client_ids: ["removed-server"] }),
  ]);
  assert.deepEqual(found.get("id-zoe"), [
    { service: "zapier", label: "Zapier", type: "tool_server", status: "connected", account: "taro@example.com" },
  ]);
  assert.deepEqual(found.get("id-copy")?.map((c) => [c.status, c.account]), [["not_connected", null]]);
  assert.deepEqual(found.get("id-broken")?.map((c) => [c.status, c.account]), [["error", null]]);
  // A server that was removed is nothing to sign in to.
  assert.deepEqual(found.get("id-gone"), []);
  // Tool servers are on our record: no status is asked of anything.
  assert.deepEqual(asked, []);
  // The account is never the bare id only its provider can read.
  assert.deepEqual(claimsAsked, [["email", "preferred_username", "name"]]);
});

test("stored sign-ins are read only for an agent's own connected tool server", async () => {
  tables.agent_mcp_servers = [
    server({ id: "r1", agent_id: "id-zoe", oauth_status: "active", oauth_data_enc: { account: "taro@example.com" } }),
    server({ id: "r2", agent_id: "id-other-agent", oauth_status: "active", oauth_data_enc: { account: "hana@example.com" } }),
  ];
  await load([agent("copy", { mcp_client_ids: ["zapier"] })]);
  assert.ok(selected.every((read) => !read.columns.includes("oauth_data_enc")), "nothing connected: no stored sign-in is read");
  selected = [];
  const found = await load([agent("zoe", { mcp_client_ids: ["zapier"] })]);
  assert.equal(found.get("id-zoe")?.[0]?.account, "taro@example.com");
  assert.equal(selected.filter((read) => read.columns.includes("oauth_data_enc")).length, 1);
  assert.equal(claimsAsked.length, 1);
});

test("a tool server is named from our list, never from another agent's row, and the order is fixed", async () => {
  tables.agent_mcp_servers = [
    server({ id: "r1", runtime_mcp_client_id: "zz-own", runtime_server_key: "zz-own", name: "Somebody's label", agent_id: "id-other-agent" }),
    server({ id: "r2", runtime_mcp_client_id: "aa-own", runtime_server_key: "aa-own", name: "Our CRM", agent_id: "id-a1" }),
    server({ id: "r3", agent_id: "id-other-agent", name: "Renamed by someone" }),
  ];
  const found = await load([agent("a1", { mcp_client_ids: ["zz-own", "zapier", "aa-own"] })]);
  assert.deepEqual(found.get("id-a1")?.map((c) => [c.service, c.label]), [
    ["aa-own", "Our CRM"],
    ["zapier", "Zapier"],
    ["zz-own", "zz-own"],
  ]);
});

test("when tool servers cannot be read, each is unknown and the list still answers", async () => {
  tableError.agent_mcp_servers = "connection reset";
  says = { gws: { a1: { status: "active", accountEmail: "taro@example.com", source: "agent" } } };
  const found = await load([agent("a1", { tool_names: ["gws_read"], mcp_client_ids: ["zapier", "freee"] })]);
  assert.deepEqual(found.get("id-a1")?.map((c) => [c.service, c.type, c.status]), [
    ["gws", "account", "connected"],
    ["freee", "tool_server", "unknown"],
    ["zapier", "tool_server", "unknown"],
  ]);
});

test("freee is two sign-ins: the account for receipts and the tool server for its data", async () => {
  says = { freee: { fumi: { status: "active", accountEmail: "keiri@example.com", source: "agent" } } };
  tables.agent_mcp_servers = [
    server({ id: "r1", runtime_mcp_client_id: "freee", runtime_server_key: "freee", name: "freee", agent_id: "id-fumi" }),
  ];
  const found = await load([agent("fumi", { tool_names: ["freee_upload_receipt"], mcp_client_ids: ["freee"] })]);
  assert.deepEqual(found.get("id-fumi")?.map((c) => [c.service, c.type, c.status, c.account]), [
    ["freee", "account", "connected", "keiri@example.com"],
    ["freee", "tool_server", "not_connected", null],
  ]);
});
