import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";

import { groupMemberTools, knownRuntimeToolIds, listToolCatalog, resolveToolsByName } from "../tools.js";
import { RENAMED_TOOL_IDS } from "../tool-id-aliases.js";
import {
  GROUP_CREATE_TOOL_ID,
  GROUP_POST_TOOL_ID,
  GROUP_READ_TOOL_ID,
  groupCreateTool,
  groupPostTool,
  groupReadTool,
} from "./groups.js";

const GROUP_IDS = [GROUP_POST_TOOL_ID, GROUP_READ_TOOL_ID, GROUP_CREATE_TOOL_ID];

const TENANT_ID = "tenant-1";
const SECRET = "gateway-secret";
const API_URL = "https://agent-os.example";

type Call = { url: string; body: Record<string, unknown>; headers: Record<string, string> };

let calls: Call[] = [];
let respond: () => { status: number; body: unknown };
const realFetch = globalThis.fetch;
const savedEnv: Record<string, string | undefined> = {};

function stubFetch(): void {
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({
      url: String(url),
      body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
      headers,
    });
    const { status, body } = respond();
    return new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;
}

type ToolContext = Parameters<NonNullable<typeof groupPostTool.execute>>[1];

/**
 * A tool-call context. The group tools read `agent.agentId` and, from the
 * request context, `user_id` / `owner_user_id` / `trigger_kind` — all
 * optional except the agent, because unattended posting is the point.
 */
function context(
  values: Record<string, string | undefined> = {},
  agentSlug: string | null = "daily-brief",
): ToolContext {
  return {
    ...(agentSlug ? { agent: { agentId: agentSlug } } : {}),
    requestContext: { get: (key: string) => values[key] },
  } as unknown as ToolContext;
}

function run<T>(execute: unknown, input: unknown, ctx: ToolContext): Promise<T> {
  return (execute as (i: unknown, c: ToolContext) => Promise<T>)(input, ctx);
}

beforeEach(() => {
  calls = [];
  respond = () => ({ status: 200, body: {} });
  for (const key of ["TENANT_ID", "FUNFO_GATEWAY_SECRET", "APP_URL"]) {
    savedEnv[key] = process.env[key];
  }
  process.env.TENANT_ID = TENANT_ID;
  process.env.FUNFO_GATEWAY_SECRET = SECRET;
  process.env.APP_URL = API_URL;
  stubFetch();
});

afterEach(() => {
  globalThis.fetch = realFetch;
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("Group tool registration", () => {
  it("resolves every group id through the runtime tool registry", () => {
    const resolved = resolveToolsByName(GROUP_IDS, { agentSlug: "daily-brief" });
    assert.deepEqual(Object.keys(resolved).sort(), [...GROUP_IDS].sort());
  });

  // Agents stored before the rename carry `feed_*` in their tool_names, and an
  // unknown id is dropped silently at build — the alias is what keeps them
  // from quietly losing the tools.
  it("resolves the pre-rename feed_* ids to the group tools, under the new names", () => {
    const resolved = resolveToolsByName(["feed_post", "feed_read", "feed_channel_create"], {
      agentSlug: "daily-brief",
    });
    assert.deepEqual(Object.keys(resolved).sort(), [...GROUP_IDS].sort());
    assert.equal(resolved[GROUP_READ_TOOL_ID]?.id, GROUP_READ_TOOL_ID);
  });

  // Being added to a group hands out read + post for it; opening groups stays
  // a governed, by-hand grant.
  it("group membership attaches group_read and group_post, never group_create", () => {
    assert.deepEqual(Object.keys(groupMemberTools()).sort(), [GROUP_POST_TOOL_ID, GROUP_READ_TOOL_ID]);
  });

  it("aliases every old id onto an id the registry actually serves", () => {
    const known = knownRuntimeToolIds();
    for (const [oldId, newId] of Object.entries(RENAMED_TOOL_IDS)) {
      assert.ok(known.has(newId), `${oldId} → ${newId} targets no registered tool`);
      if (oldId.startsWith("feed_")) assert.ok(GROUP_IDS.includes(newId), `${oldId} → ${newId} targets no group tool`);
    }
  });

  it("lists every group id in the tool catalog so agents can discover them", () => {
    const catalogued = new Set(listToolCatalog().map((entry) => entry.id));
    for (const id of GROUP_IDS) {
      assert.ok(catalogued.has(id), `${id} is missing from listToolCatalog()`);
    }
    for (const oldId of Object.keys(RENAMED_TOOL_IDS)) {
      assert.ok(!catalogued.has(oldId), `${oldId} must not be offered for new attaches`);
    }
  });

  // Copy obligations from docs/plans/hq-channels.md: an agent must learn from
  // the description alone that public groups are workspace-public, and that
  // attachments are the existing `<file:…>` token — not an invented shape.
  it("group_post teaches the public audience and the attachment token contract", () => {
    const description = groupPostTool.description ?? "";
    assert.match(description, /is PUBLIC/);
    assert.match(description, /<file:DRIVE_OBJECT_ID\|FILENAME>/);
    assert.match(description, /drive_upload/);
    assert.match(description, /<@u:USER_ID\|Name>/);
    assert.match(description, /<@a:agent-slug\|Name>/);
    // A mention that reached nobody used to look exactly like one that
    // worked, so the description has to send the agent to `notified`.
    assert.match(description, /notified/);
  });

  // A summary built from the first page of a busy group silently misses most
  // of the window, so the description has to teach the paging loop.
  it("group_read teaches paging, time windows and whole threads", () => {
    const description = groupReadTool.description ?? "";
    assert.match(description, /has_more/);
    assert.match(description, /next_before/);
    assert.match(description, /`since`/);
    assert.match(description, /`thread_id`/);
  });

  // The whole point of these two fields is that an agent cannot infer them:
  // whether a mention landed depends on the group's audience, and whether
  // `@everyone` fired depends on rights the agent borrows from a human.
  it("group_post reports who it notified and whether the broadcast fired", async () => {
    respond = () => ({
      status: 201,
      body: {
        message: { id: "m-1", created_at: "2026-08-24T00:00:00Z" },
        channel: { id: "c-1", slug: "public", name: "public" },
        queued_agents: [],
        notified: ["Hana Sato", "Aya"],
        broadcast: true,
      },
    });
    const result = await run<{ notified: string[]; broadcast: boolean }>(
      groupPostTool.execute,
      { group: "public", body: "ship day" },
      context(),
    );
    assert.deepEqual(result.notified, ["Hana Sato", "Aya"]);
    assert.equal(result.broadcast, true);
  });

  it("group_post reports notifying nobody rather than a bare success", async () => {
    respond = () => ({
      status: 201,
      body: {
        message: { id: "m-2", created_at: "2026-08-24T00:00:00Z" },
        channel: { id: "c-1", slug: "public", name: "public" },
      },
    });
    const result = await run<{ notified: string[]; broadcast: boolean }>(
      groupPostTool.execute,
      { group: "public", body: "@everyone standup" },
      context(),
    );
    assert.deepEqual(result.notified, []);
    assert.equal(result.broadcast, false);
  });
});

describe("Group tools fail closed", () => {
  it("refuses when the runtime has no route to the control plane", async () => {
    delete process.env.APP_URL;
    delete process.env.FUNFO_AUDIT_INGEST_URL;
    await assert.rejects(
      () => run(groupReadTool.execute, {}, context()),
      /no route to them/,
    );
    assert.equal(calls.length, 0);
  });

  it("refuses without a calling agent — every post has an author of record", async () => {
    await assert.rejects(
      () => run(groupPostTool.execute, { group: "public", body: "hi" }, context({}, null)),
      /which agent is calling/,
    );
    assert.equal(calls.length, 0);
  });

  it("surfaces the control plane's refusal verbatim (throttle, archive, 404)", async () => {
    respond = () => ({
      status: 429,
      body: { error: "you have posted 30 messages in #public within the last hour" },
    });
    await assert.rejects(
      () => run(groupPostTool.execute, { group: "public", body: "hi" }, context()),
      /30 messages in #public/,
      "the agent must see WHY it was refused, not a generic failure",
    );
  });
});

describe("group_post requests", () => {
  it("posts without a signed-in user — unattended posting is the point", async () => {
    respond = () => ({
      status: 201,
      body: {
        message: { id: "m1", created_at: "2026-08-18T00:00:00Z" },
        channel: { id: "c1", slug: "public", name: "public" },
        queued_agents: [],
      },
    });
    const result = await run(
      groupPostTool.execute,
      { group: "#public", body: "morning brief" },
      context({}),
    );

    assert.equal(calls.length, 1);
    const [call] = calls;
    assert.equal(call!.url, `${API_URL}/api/runtime/feed/post`);
    assert.equal(call!.headers.Authorization, `Bearer ${SECRET}`);
    assert.deepEqual(call!.body, {
      tenantId: TENANT_ID,
      agentSlug: "daily-brief",
      actingUserId: null,
      triggerKind: null,
      channelSlug: "#public",
      body: "morning brief",
      parentMessageId: null,
    });
    assert.deepEqual(result, {
      message_id: "m1",
      group: "public",
      created_at: "2026-08-18T00:00:00Z",
      queued_agents: [],
      // Unattended: nobody was named, and `@everyone` is borrowed authority
      // there is no one to borrow it from.
      notified: [],
      broadcast: false,
    });
  });

  it("forwards the acting user and trigger kind so the control plane can gate dispatch", async () => {
    respond = () => ({
      status: 201,
      body: { message: { id: "m1", created_at: "t" }, channel: { slug: "public" } },
    });
    await run(
      groupPostTool.execute,
      { group: "public", body: "reply", parent_message_id: "parent-1" },
      context({ user_id: "user-1", trigger_kind: "feed_channel" }),
    );
    assert.equal(calls[0]!.body.actingUserId, "user-1");
    assert.equal(calls[0]!.body.triggerKind, "feed_channel");
    assert.equal(calls[0]!.body.parentMessageId, "parent-1");
  });

  it("falls back to owner_user_id when no chat user is present", async () => {
    respond = () => ({
      status: 201,
      body: { message: { id: "m1", created_at: "t" }, channel: { slug: "public" } },
    });
    await run(
      groupPostTool.execute,
      { group: "public", body: "scheduled note" },
      context({ owner_user_id: "owner-9" }),
    );
    assert.equal(calls[0]!.body.actingUserId, "owner-9");
  });
});

describe("group_read requests", () => {
  it("normalizes groups and messages, dropping malformed entries", async () => {
    respond = () => ({
      status: 200,
      body: {
        channels: [
          { slug: "public", name: "public", purpose: null, is_default: true, last_message_at: null },
          { name: "no slug" },
        ],
        channel: { slug: "public", name: "public" },
        messages: [
          {
            message_id: "m1",
            parent_id: null,
            author: { kind: "agent", slug: "daily-brief", name: "Daily Brief" },
            body: "hello",
            created_at: "t1",
          },
          { body: "no id" },
        ],
        has_more: true,
        next_before: "2026-09-24T01:00:00.000Z|0f5c3a9e-8f3c-4c52-9a3e-1b2c3d4e5f60",
      },
    });
    const result = await run<{
      groups: { slug: string }[];
      group: { slug: string } | null;
      messages: { message_id: string; author: { kind: string } }[];
      has_more: boolean;
      next_before: string | null;
    }>(groupReadTool.execute, { group: "public" }, context({}));

    assert.deepEqual(
      result.groups.map((group) => group.slug),
      ["public"],
    );
    assert.equal(result.group?.slug, "public");
    assert.deepEqual(
      result.messages.map((message) => message.message_id),
      ["m1"],
    );
    assert.equal(result.messages[0]!.author.kind, "agent");
    assert.equal(result.has_more, true);
    assert.equal(result.next_before, "2026-09-24T01:00:00.000Z|0f5c3a9e-8f3c-4c52-9a3e-1b2c3d4e5f60");
    assert.deepEqual(calls[0]!.body.channelSlug, "public");
  });

  it("lists groups without a group argument", async () => {
    respond = () => ({ status: 200, body: { channels: [], channel: null, messages: [] } });
    const result = await run<{ group: unknown; has_more: boolean; next_before: unknown }>(
      groupReadTool.execute,
      {},
      context({}),
    );
    assert.equal(result.group, null);
    // A control plane that predates paging sends neither field.
    assert.equal(result.has_more, false);
    assert.equal(result.next_before, null);
    assert.equal(calls[0]!.body.channelSlug, null);
  });

  it("forwards the paging window and thread, reading null as omitted", async () => {
    respond = () => ({ status: 200, body: { channels: [], channel: null, messages: [] } });
    await run(
      groupReadTool.execute,
      {
        group: "public",
        limit: 100,
        since: " 2026-09-24T00:00:00+09:00 ",
        before: "cursor-1",
        thread_id: "root-1",
      },
      context({}),
    );
    assert.equal(calls[0]!.body.limit, 100);
    assert.equal(calls[0]!.body.since, "2026-09-24T00:00:00+09:00");
    assert.equal(calls[0]!.body.before, "cursor-1");
    assert.equal(calls[0]!.body.threadId, "root-1");

    await run(
      groupReadTool.execute,
      { group: "public", since: null, before: null, thread_id: null, limit: null },
      context({}),
    );
    assert.equal(calls[1]!.body.since, null);
    assert.equal(calls[1]!.body.before, null);
    assert.equal(calls[1]!.body.threadId, null);
    assert.equal(calls[1]!.body.limit, null);
  });
});

describe("group_create requests", () => {
  it("returns the new group", async () => {
    respond = () => ({
      status: 201,
      body: { channel: { id: "c9", slug: "daily-briefs", name: "Daily briefs", purpose: "p" } },
    });
    const result = await run(
      groupCreateTool.execute,
      { name: "  Daily briefs  ", purpose: "p" },
      context({}),
    );
    assert.deepEqual(result, {
      group_id: "c9",
      slug: "daily-briefs",
      name: "Daily briefs",
      purpose: "p",
    });
    assert.equal(calls[0]!.body.name, "Daily briefs", "the name is trimmed before it is stored");
  });

  it("fails loudly when create comes back without the group", async () => {
    respond = () => ({ status: 201, body: { channel: {} } });
    await assert.rejects(
      () => run(groupCreateTool.execute, { name: "X" }, context({})),
      /did not return the new group/,
    );
  });
});
