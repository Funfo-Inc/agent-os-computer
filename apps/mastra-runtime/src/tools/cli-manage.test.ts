import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";

import { ADMIN_ONLY_TOOL_IDS, adminOnlyTools, listToolCatalog } from "../tools.js";
import { CLI_MANAGE_TOOL_ID, cliManageTool } from "./cli-manage.js";

const API_URL = "https://agent-os.example";

type Call = { url: string; body: Record<string, unknown> };

let calls: Call[] = [];
let actingScope: Record<string, unknown> = { all: true };
let cliToolsReply: { status: number; body: unknown } = { status: 200, body: {} };
const realFetch = globalThis.fetch;
const savedEnv: Record<string, string | undefined> = {};

type ToolContext = Parameters<NonNullable<typeof cliManageTool.execute>>[1];

function context(userId: string | null, agentSlug = "administrator"): ToolContext {
  const values: Record<string, string | undefined> = {
    user_id: userId ?? undefined,
    agent_slug: agentSlug,
  };
  return { requestContext: { get: (key: string) => values[key] } } as unknown as ToolContext;
}

function run(input: unknown, ctx: ToolContext): Promise<Record<string, unknown>> {
  return (cliManageTool.execute as (i: unknown, c: ToolContext) => Promise<Record<string, unknown>>)(
    input,
    ctx,
  );
}

// The acting-scope lookup is cached per user for the turn, so every test
// signs in as a different person.
let userCounter = 0;
const nextUser = () => `user-${++userCounter}`;

beforeEach(() => {
  calls = [];
  actingScope = { all: true };
  cliToolsReply = { status: 200, body: { tools: [] } };
  for (const key of ["TENANT_ID", "FUNFO_GATEWAY_SECRET", "APP_URL"]) savedEnv[key] = process.env[key];
  process.env.TENANT_ID = "tenant-1";
  process.env.FUNFO_GATEWAY_SECRET = "gateway-secret";
  process.env.APP_URL = API_URL;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    calls.push({ url: String(url), body });
    const reply = String(url).endsWith("/api/runtime/agents/acting-scope")
      ? { status: 200, body: actingScope }
      : cliToolsReply;
    return new Response(JSON.stringify(reply.body), {
      status: reply.status,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("cli_manage attachment", () => {
  it("rides with the admin agent and nobody else", () => {
    assert.ok(ADMIN_ONLY_TOOL_IDS.has(CLI_MANAGE_TOOL_ID));
    assert.ok(CLI_MANAGE_TOOL_ID in adminOnlyTools("administrator"));
    assert.ok(CLI_MANAGE_TOOL_ID in adminOnlyTools("leader"));
    assert.equal(CLI_MANAGE_TOOL_ID in adminOnlyTools("assistant-c639fcc9"), false);
  });

  it("is listed as an admin-only ops tool", () => {
    const entry = listToolCatalog().find((tool) => tool.id === CLI_MANAGE_TOOL_ID);
    assert.equal(entry?.adminOnly, true);
    assert.equal(entry?.category, "Agent computer ops");
  });
});

describe("cli_manage calls", () => {
  it("refuses a person who is not an owner or admin, before touching the CLIs", async () => {
    actingScope = { all: false, agents: [] };
    await assert.rejects(
      run({ action: "update", cli: "lark-cli" }, context(nextUser())),
      /only agent computer owners\/admins/,
    );
    assert.equal(
      calls.some((call) => call.url.endsWith("/api/runtime/cli-tools")),
      false,
    );
  });

  it("refuses a background lane with no signed-in person", async () => {
    await assert.rejects(run({ action: "list" }, context(null)), /authenticated chat user/);
  });

  it("needs a CLI key to install or update", async () => {
    await assert.rejects(run({ action: "install" }, context(nextUser())), /`cli` is required/);
  });

  it("sends the person, the agent and the request to the control plane", async () => {
    const user = nextUser();
    cliToolsReply = { status: 200, body: { ok: true, key: "lark-cli", previousVersion: "1.0.68", version: "1.0.98" } };
    const result = await run({ action: "update", cli: "lark-cli" }, context(user));
    assert.deepEqual(result, { ok: true, key: "lark-cli", previousVersion: "1.0.68", version: "1.0.98" });
    const call = calls.find((c) => c.url === `${API_URL}/api/runtime/cli-tools`);
    assert.deepEqual(call?.body, {
      tenantId: "tenant-1",
      actingUserId: user,
      agentSlug: "administrator",
      action: "update",
      toolKey: "lark-cli",
    });
  });

  it("passes the control plane's refusal through", async () => {
    cliToolsReply = { status: 409, body: { error: "install already in progress" } };
    await assert.rejects(
      run({ action: "install", cli: "vercel-cli" }, context(nextUser())),
      /HTTP 409.*install already in progress/,
    );
  });

  it("explains an unknown key, and an Agent OS deployment that predates the route", async () => {
    cliToolsReply = { status: 404, body: { error: "unknown CLI 'nope'" } };
    await assert.rejects(run({ action: "update", cli: "nope" }, context(nextUser())), /unknown CLI 'nope'/);
    cliToolsReply = { status: 404, body: {} };
    await assert.rejects(run({ action: "list" }, context(nextUser())), /older than the agent computer/);
  });
});
