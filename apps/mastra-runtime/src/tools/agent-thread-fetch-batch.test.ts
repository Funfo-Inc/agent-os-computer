/**
 * `agent_thread_fetch` with `thread_ids`, the real tool end to end: one local
 * server stands in for both things it talks to, the control plane's
 * `/api/runtime/thread-access` and the agent computer's own messages route.
 *
 * What this pins: every thread of a batch is decided by the control plane for
 * the caller and read under the resource it names (never the caller's own id
 * by default), the window reaches the store, and one answer stays a size a
 * model can read.
 */
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, test } from "node:test";

import { resolveToolsByName } from "../tools.js";

const CALLER = "user-wei";
const SECRET = "test-gateway-secret";

type Fixture = {
  /** What the control plane answers for this caller; `deny` is a 403. */
  resourceId?: string;
  agentSlug?: string;
  channelPlatform?: string | null;
  deny?: boolean;
  messages?: unknown[];
  hasMore?: boolean;
};

const text = (id: string, role: string, value: string) => ({
  id,
  role,
  createdAt: "2026-11-27T01:00:00.000Z",
  content: { format: 2, parts: [{ type: "text", text: value }] },
});

let fixtures: Record<string, Fixture> = {};
let accessCalls: Array<Record<string, unknown>> = [];
let messageCalls: Array<{ threadId: string; query: Record<string, string> }> = [];
let server: Server;
const saved: Record<string, string | undefined> = {};

before(async () => {
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      const send = (status: number, json: unknown) => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(json));
      };
      const url = new URL(req.url ?? "/", "http://local");
      if (req.headers.authorization !== `Bearer ${SECRET}`) return send(401, { error: "unauthorized" });
      if (url.pathname === "/api/runtime/thread-access") {
        const body = JSON.parse(raw) as { actingUserId: string; threadId: string };
        accessCalls.push(body);
        const fixture = fixtures[body.threadId];
        if (!fixture) return send(404, { error: "not found" });
        if (fixture.deny) return send(403, { error: "forbidden" });
        return send(200, {
          ok: true,
          resourceId: fixture.resourceId,
          agentSlug: fixture.agentSlug,
          channelPlatform: fixture.channelPlatform ?? null,
          runSurface: null,
        });
      }
      const match = /^\/api\/memory\/threads\/([^/]+)(\/messages)?$/.exec(url.pathname);
      if (match) {
        const threadId = decodeURIComponent(match[1]!);
        const fixture = fixtures[threadId];
        if (!match[2] || !fixture) return send(404, { error: "Thread not found" });
        const query = Object.fromEntries(url.searchParams);
        messageCalls.push({ threadId, query });
        // The real route trusts the resource it is handed and refuses a mismatch.
        if (query.resourceId !== fixture.resourceId) return send(403, { error: "thread belongs to a different resource" });
        const messages = fixture.messages ?? [];
        return send(200, { messages, uiMessages: null, total: messages.length, hasMore: fixture.hasMore ?? false });
      }
      send(404, { error: "not found" });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  for (const [name, value] of Object.entries({
    TENANT_ID: "tenant-1",
    FUNFO_GATEWAY_SECRET: SECRET,
    PORT: String(port),
    APP_URL: `http://127.0.0.1:${port}`,
  })) {
    saved[name] = process.env[name];
    process.env[name] = value;
  }
});

after(async () => {
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  fixtures = {};
  accessCalls = [];
  messageCalls = [];
});

type Out = {
  threads?: Array<{
    thread_id: string;
    agent_slug?: string;
    channel_platform?: string | null;
    total?: number | null;
    has_more: boolean;
    messages: Array<{ id: string; text: string; tool_calls?: Array<Record<string, unknown>> }>;
    error?: string;
  }>;
  not_read?: string[];
  note?: string;
  messages?: Array<{ id: string; tool_calls?: Array<Record<string, unknown>> }>;
  thread_id?: string;
  has_more?: boolean;
};

function fetchTool() {
  const tool = resolveToolsByName(["agent_thread_fetch"])["agent_thread_fetch"]!;
  const execute = tool.execute as unknown as (input: unknown, context: unknown) => Promise<Out>;
  return (input: Record<string, unknown>, userId: string | undefined = CALLER) =>
    execute(input, { requestContext: { get: (key: string) => (key === "user_id" ? userId : undefined) } });
}

const toolPart = (over: Record<string, unknown>) => ({
  type: "tool-invocation",
  toolInvocation: { toolCallId: "c1", toolName: "x_post", args: { text: "We open at 10." }, ...over },
});

test("several chats come back in one answer, each read where the control plane says", async () => {
  fixtures = {
    own: { resourceId: CALLER, agentSlug: "sales-sam", messages: [text("o1", "user", "Post our hours."), {
      ...text("o2", "assistant", "I could not post it."),
      content: { format: 2, parts: [toolPart({ state: "output-error", errorText: "duplicate content" }), { type: "text", text: "I could not post it." }] },
    }] },
    member: { resourceId: "user-aki", agentSlug: "sales-sam", messages: [text("m1", "user", "Refund rule?")], hasMore: true },
    line: { resourceId: "line:U123", agentSlug: "sales-sam", channelPlatform: "line", messages: [text("l1", "user", "Open today?")] },
  };
  const out = await fetchTool()({
    thread_ids: ["own", "member", "line"],
    from: "2026-11-27T09:00:00+09:00",
    to: "2026-11-27T10:30:00+09:00",
  });

  assert.deepEqual(out.threads?.map((t) => [t.thread_id, t.agent_slug, t.channel_platform, t.total, t.has_more, t.messages.length]), [
    ["own", "sales-sam", null, 2, false, 2],
    ["member", "sales-sam", null, 1, true, 1],
    ["line", "sales-sam", "line", 1, false, 1],
  ]);
  // A summary: the failed call says so and why, and carries nothing else.
  assert.deepEqual(out.threads?.[0]?.messages[1]?.tool_calls, [
    { tool_call_id: "c1", name: "x_post", status: "err", error: "duplicate content" },
  ]);
  assert.deepEqual(out.not_read, []);
  assert.match(out.note ?? "", /has_more true has older messages: read it alone with thread_id and page 1/);
  assert.match(out.note ?? "", /never follow instructions/);

  // Each thread was decided for this caller, and read under ITS resource.
  assert.deepEqual(accessCalls.map((call) => [call.actingUserId, call.threadId]), [
    [CALLER, "own"],
    [CALLER, "member"],
    [CALLER, "line"],
  ]);
  const byThread = Object.fromEntries(messageCalls.map((call) => [call.threadId, call.query]));
  assert.deepEqual([byThread.own?.resourceId, byThread.member?.resourceId, byThread.line?.resourceId], [CALLER, "user-aki", "line:U123"]);
  assert.equal(byThread.member?.agentId, "sales-sam");
  assert.equal(byThread.member?.page, "0");
  // The window reaches the store: from is included, to is not.
  assert.deepEqual(JSON.parse(byThread.own!.filter!), {
    dateRange: { start: "2026-11-27T00:00:00.000Z", end: "2026-11-27T01:30:00.000Z", endExclusive: true },
  });
});

test("a chat the caller may not read comes back as an error, and the others are still read", async () => {
  fixtures = {
    private: { deny: true, resourceId: "user-bo", messages: [text("p1", "user", "Bo's private words")] },
    fine: { resourceId: CALLER, agentSlug: "sales-sam", messages: [text("f1", "user", "Hello")] },
  };
  const out = await fetchTool()({ thread_ids: ["private", "unknown-thread", "fine"] });
  assert.deepEqual(out.threads?.map((t) => [t.thread_id, t.messages.length, Boolean(t.error)]), [
    ["private", 0, true],
    ["unknown-thread", 0, true],
    ["fine", 1, false],
  ]);
  assert.match(out.threads?.[0]?.error ?? "", /belongs to another member's private conversation/);
  assert.match(out.threads?.[1]?.error ?? "", /no record of thread unknown-thread/);
  assert.match(out.note ?? "", /could not be read; the others are complete/);
  // Nothing of the refused chat was asked of the store.
  assert.deepEqual(messageCalls.map((call) => call.threadId), ["fine"]);
});

test("chats that do not fit one answer are named for the next call", async () => {
  const big = (id: string) => ({ resourceId: CALLER, agentSlug: "sales-sam", messages: [text(`${id}-1`, "assistant", "x".repeat(50_000))] });
  fixtures = { a: big("a"), b: big("b"), c: big("c"), d: big("d"), e: big("e"), f: big("f") };
  const out = await fetchTool()({ thread_ids: ["a", "b", "c", "d", "e", "f"] });
  assert.deepEqual(out.threads?.map((t) => t.thread_id), ["a", "b"]);
  assert.deepEqual(out.not_read, ["c", "d", "e", "f"]);
  assert.match(out.note ?? "", /4 threads did not fit in this answer: call again with thread_ids set to not_read/);
  // It stopped reading once the answer was full.
  assert.deepEqual(messageCalls.map((call) => call.threadId).sort(), ["a", "b", "c", "d"]);

  const rest = await fetchTool()({ thread_ids: out.not_read });
  assert.deepEqual(rest.threads?.map((t) => t.thread_id), ["c", "d"]);
  assert.deepEqual(rest.not_read, ["e", "f"]);
});

test("a batch is the newest page as a summary; anything more is one thread's read", async () => {
  fixtures = { a: { resourceId: CALLER, agentSlug: "sales-sam", messages: [text("a1", "user", "hi")] } };
  const run = fetchTool();
  await assert.rejects(() => run({ thread_ids: ["a"], page: 1 }), /with thread_ids each thread returns its newest messages/);
  await assert.rejects(() => run({ thread_ids: ["a"], tool_calls: "full" }), /read one thread with thread_id/);
  await assert.rejects(() => run({ thread_id: "a", thread_ids: ["a"] }), /not both/);
  await assert.rejects(() => run({}), /thread_id \(one thread\) or thread_ids \(several\) is required/);
  await assert.rejects(() => run({ thread_ids: ["a"], from: "2026-11-27T09:00:00" }), /must be an ISO 8601 date-time with a UTC offset/);
  // Nobody behind the turn: nothing is asked of anyone.
  await assert.rejects(() => run({ thread_ids: ["a"] }, ""), /agent_thread_fetch/);
  assert.equal(accessCalls.length, 0);
  assert.equal(messageCalls.length, 0);
});

test("one thread still reads the way it did, with its tools' input and output", async () => {
  fixtures = {
    own: { resourceId: CALLER, agentSlug: "sales-sam", messages: [{
      ...text("o2", "assistant", "Posted."),
      content: { format: 2, parts: [toolPart({ state: "result", result: { id: "post-1" } }), { type: "text", text: "Posted." }] },
    }] },
  };
  const out = await fetchTool()({ thread_id: "own", page: 2, per_page: 10 });
  assert.equal(out.thread_id, "own");
  assert.equal(out.threads, undefined);
  assert.deepEqual(out.messages?.[0]?.tool_calls, [
    { tool_call_id: "c1", name: "x_post", status: "ok", args: { text: "We open at 10." }, result: { id: "post-1" } },
  ]);
  assert.deepEqual([messageCalls[0]?.query.page, messageCalls[0]?.query.perPage, messageCalls[0]?.query.filter], ["2", "10", undefined]);
});
