import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import { fetchLarkGroupAccess, resetLarkGroupAccessCacheForTests } from "./lark-group-access.js";

type Reply = { status?: number; body: unknown };

/** A fake Lark API: routes by path, records every URL it was asked for. */
function fakeLark(routes: { chats: Reply[] | Reply; messages?: Reply }) {
  const calls: string[] = [];
  const chatPages = Array.isArray(routes.chats) ? [...routes.chats] : [routes.chats];
  const fetchFn = (async (input: string | URL) => {
    const url = new URL(String(input));
    calls.push(`${url.pathname}?${url.searchParams}`);
    const reply =
      url.pathname === "/open-apis/im/v1/chats"
        ? chatPages.length > 1
          ? chatPages.shift()!
          : chatPages[0]
        : url.pathname === "/open-apis/im/v1/messages"
          ? routes.messages
          : undefined;
    if (!reply) return new Response("not found", { status: 404 });
    return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200 });
  }) as typeof fetch;
  return { fetchFn, calls };
}

const app = { appId: "cli_aae0", appSecret: "s", brand: "lark" };
const deps = (fetchFn: typeof fetch, now = () => 0) => ({ fetch: fetchFn, token: async () => "t", now });
const chats = (items: Array<{ chat_id: string; name: string; chat_mode?: string }>, more?: string) => ({
  body: { code: 0, data: { items, has_more: Boolean(more), page_token: more ?? "" } },
});

describe("fetchLarkGroupAccess", () => {
  beforeEach(() => resetLarkGroupAccessCacheForTests());

  it("reports the groups and 'cannot read' when Lark answers 230027, with the grant link", async () => {
    // A customer's 入金 bot on 2026-10-11: in three groups, without im:message.group_msg.
    const lark = fakeLark({
      chats: chats([
        { chat_id: "oc_c86d", name: "入金報告 渡部エリア" },
        { chat_id: "oc_7660", name: "入金報告 本部" },
      ]),
      messages: { status: 400, body: { code: 230027, msg: "Lack of necessary permissions, ext=need scope: im:message.group_msg" } },
    });
    const access = await fetchLarkGroupAccess(app, deps(lark.fetchFn));
    assert.deepEqual(access.groups, [
      { chatId: "oc_c86d", name: "入金報告 渡部エリア" },
      { chatId: "oc_7660", name: "入金報告 本部" },
    ]);
    assert.equal(access.canReadGroupMessages, false);
    assert.equal(access.error, null);
    assert.equal(
      access.grantUrl,
      "https://open.larksuite.com/app/cli_aae0/auth?q=im%3Amessage.group_msg&op_from=openapi&token_type=tenant",
    );
    // One history probe, on the first group, one message.
    assert.deepEqual(lark.calls.filter((c) => c.startsWith("/open-apis/im/v1/messages")), [
      "/open-apis/im/v1/messages?container_id_type=chat&container_id=oc_c86d&page_size=1",
    ]);
  });

  it("reports 'can read' when the history call succeeds", async () => {
    const lark = fakeLark({
      chats: chats([{ chat_id: "oc_lab", name: "Agent OS AI Lab" }]),
      messages: { body: { code: 0, data: { items: [] } } },
    });
    const access = await fetchLarkGroupAccess(app, deps(lark.fetchFn));
    assert.equal(access.canReadGroupMessages, true);
  });

  it("has nothing to check when the bot is in no group, and skips p2p chats", async () => {
    const lark = fakeLark({ chats: chats([{ chat_id: "oc_dm", name: "", chat_mode: "p2p" }]) });
    const access = await fetchLarkGroupAccess(app, deps(lark.fetchFn));
    assert.deepEqual(access.groups, []);
    assert.equal(access.canReadGroupMessages, null);
    assert.equal(lark.calls.some((c) => c.startsWith("/open-apis/im/v1/messages")), false);
  });

  it("follows pages, and answers null with the reason when Lark fails", async () => {
    const paged = fakeLark({
      chats: [chats([{ chat_id: "oc_1", name: "a" }], "p2"), chats([{ chat_id: "oc_2", name: "b" }])],
      messages: { body: { code: 0, data: {} } },
    });
    const access = await fetchLarkGroupAccess(app, deps(paged.fetchFn));
    assert.deepEqual(access.groups.map((g) => g.chatId), ["oc_1", "oc_2"]);
    assert.ok(paged.calls.some((c) => c.includes("page_token=p2")));

    resetLarkGroupAccessCacheForTests();
    const broken = fakeLark({ chats: { status: 400, body: { code: 99991672, msg: "Access denied" } } });
    const failed = await fetchLarkGroupAccess(app, deps(broken.fetchFn));
    assert.equal(failed.canReadGroupMessages, null);
    assert.match(String(failed.error), /listing groups failed: 99991672 Access denied/);
  });

  it("serves a cached answer until it expires or a refresh is asked for", async () => {
    let clock = 0;
    const lark = fakeLark({
      chats: chats([{ chat_id: "oc_c86d", name: "g" }]),
      messages: { status: 400, body: { code: 230027, msg: "need scope" } },
    });
    const now = () => clock;
    await fetchLarkGroupAccess(app, deps(lark.fetchFn, now));
    const callsAfterFirst = lark.calls.length;
    await fetchLarkGroupAccess(app, deps(lark.fetchFn, now));
    assert.equal(lark.calls.length, callsAfterFirst, "cached");
    await fetchLarkGroupAccess({ ...app, refresh: true }, deps(lark.fetchFn, now));
    assert.ok(lark.calls.length > callsAfterFirst, "refresh bypasses the cache");
    const callsAfterRefresh = lark.calls.length;
    clock += 6 * 60_000;
    await fetchLarkGroupAccess(app, deps(lark.fetchFn, now));
    assert.ok(lark.calls.length > callsAfterRefresh, "expired after five minutes");
  });
});
