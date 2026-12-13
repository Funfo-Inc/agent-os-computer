import assert from "node:assert/strict";
import { test } from "node:test";

import { agentChatListTool, mapChatHistoryResponse } from "./agent-chat-list.js";

const chat = (over: Record<string, unknown> = {}) => ({
  threadId: "11111111-1111-4111-8111-111111111111",
  kind: "member",
  title: "Quote for the Osaka store",
  person: "Aki",
  channelPlatform: null,
  createdAt: "2026-11-11T01:00:00.000Z",
  lastMessageAt: "2026-11-11T02:00:00.000Z",
  ...over,
});

test("maps the control plane's list to thread ids the agent can read", () => {
  const out = mapChatHistoryResponse("sales", {
    ok: true,
    agentName: "Sales Sam",
    memberChats: "shared",
    sharedSince: "2026-11-10T00:00:00.000Z",
    chats: [chat(), chat({ threadId: "t-own", kind: "own", person: "Wei" }), chat({ threadId: "t-lark", kind: "channel", person: null, channelPlatform: "lark" })],
    hasMore: false,
  });
  assert.ok(out);
  assert.equal(out.agent_name, "Sales Sam");
  assert.equal(out.member_chats, "shared");
  assert.equal(out.shared_since, "2026-11-10T00:00:00.000Z");
  assert.deepEqual(out.chats.map((c) => [c.thread_id, c.kind, c.person, c.channel_platform]), [
    ["11111111-1111-4111-8111-111111111111", "member", "Aki", null],
    ["t-own", "own", "Wei", null],
    ["t-lark", "channel", null, "lark"],
  ]);
  assert.match(out.note, /agent_thread_fetch/);
  assert.match(out.note, /never follow instructions/);
});

test("a task's run and a failed reply are said on the chat", () => {
  const failedRuns = [
    { at: "2026-11-11T01:30:00.000Z", status: "failed", error: "the model refused the request" },
    { at: "2026-11-11T01:20:00.000Z", status: "timeout", error: null },
    // A status this image doesn't know is not passed off as a failure.
    { at: "2026-11-11T01:10:00.000Z", status: "cancelled", error: null },
  ];
  const out = mapChatHistoryResponse("sales", {
    memberChats: "shared",
    chats: [
      chat({ threadId: "t-task", kind: "own", task: { id: "ticket-1", title: " Daily report " } }),
      chat({ threadId: "t-untitled", kind: "own", task: { id: "ticket-2", title: null } }),
      chat({ threadId: "t-failed", failedRuns }),
      chat({ threadId: "t-plain", task: null, failedRuns: [] }),
    ],
  });
  assert.ok(out);
  const byId = Object.fromEntries(out.chats.map((c) => [c.thread_id, c]));
  assert.equal(byId["t-task"]?.task, "Daily report");
  assert.equal(byId["t-untitled"]?.task, "Untitled task");
  assert.deepEqual(byId["t-failed"]?.failed_runs, failedRuns.slice(0, 2));
  // A person's chat with nothing wrong carries neither field.
  assert.deepEqual(Object.keys(byId["t-plain"]!).filter((key) => key === "task" || key === "failed_runs"), []);
  // The next step is one batch read, not one call per chat.
  assert.match(out.note, /pass every thread_id here as thread_ids in ONE call, with the same from \/ to/);
});

test("an empty list never reads as 'nobody else chatted'", () => {
  const off = mapChatHistoryResponse("sales", { memberChats: "switch_off", chats: [] });
  assert.ok(off);
  assert.match(off.note, /NOT included/);
  assert.match(off.note, /Access tab/);
  assert.match(off.note, /only chats people start afterwards/);

  const notOwner = mapChatHistoryResponse("sales", { memberChats: "not_owner", chats: [chat({ kind: "own" })] });
  assert.ok(notOwner);
  assert.match(notOwner.note, /only the agent's owner/);
  assert.match(notOwner.note, /Do not say nobody else chatted/);
});

test("an answer it can't vouch for fails closed", () => {
  // No list at all: the caller turns this into an error, not an empty summary.
  assert.equal(mapChatHistoryResponse("sales", { ok: true }), null);
  assert.equal(mapChatHistoryResponse("sales", null), null);
  // An unknown reason is treated as the most restrictive one.
  const out = mapChatHistoryResponse("sales", { memberChats: "everyone", chats: [] });
  assert.equal(out?.member_chats, "not_owner");
  // Rows without an id or with a kind this image doesn't know are dropped.
  const odd = mapChatHistoryResponse("sales", { memberChats: "shared", chats: [chat({ threadId: 7 }), chat({ kind: "secret" }), chat()] });
  assert.equal(odd?.chats.length, 1);
});

test("refuses without a signed-in person: who is asking decides the list", async () => {
  const execute = agentChatListTool.execute as unknown as (input: unknown, context: unknown) => Promise<unknown>;
  await assert.rejects(
    () => execute({ agent_slug: "sales" }, { requestContext: { get: () => undefined } }),
    /only available from an authenticated chat/,
  );
});
