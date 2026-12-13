import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { parseLarkChatMembersPage } from "./lark-chat-members.js";

describe("parseLarkChatMembersPage", () => {
  it("maps member ids to trimmed names and carries the next page token only while has_more", () => {
    const page = parseLarkChatMembersPage({
      code: 0,
      data: {
        items: [
          { member_id_type: "open_id", member_id: "ou_alice", name: " 田中 ", tenant_key: "t" },
          { member_id_type: "open_id", member_id: "ou_bob", name: "鈴木" },
          { member_id_type: "open_id", member_id: "ou_blank", name: "  " },
          { member_id_type: "open_id", name: "no id" },
          null,
        ],
        has_more: true,
        page_token: "next-1",
        member_total: 3,
      },
    });
    assert.ok(page);
    assert.deepEqual([...page.names], [["ou_alice", "田中"], ["ou_bob", "鈴木"]]);
    assert.equal(page.nextToken, "next-1");

    const last = parseLarkChatMembersPage({
      code: 0,
      data: { items: [], has_more: false, page_token: "stale" },
    });
    assert.ok(last);
    assert.equal(last.names.size, 0);
    assert.equal(last.nextToken, null);
  });

  it("is null for API errors and unexpected shapes", () => {
    assert.equal(parseLarkChatMembersPage({ code: 230002, msg: "bot not in chat" }), null);
    assert.equal(parseLarkChatMembersPage({ code: 0 }), null);
    assert.equal(parseLarkChatMembersPage("nope"), null);
    assert.equal(parseLarkChatMembersPage(null), null);
  });
});
