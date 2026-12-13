import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { listLarkThreadMessages } from "./lark-thread-history.js";

function fakeAdapter(pages: Array<{ items: unknown[]; has_more?: boolean; page_token?: string }>) {
  const calls: Array<Record<string, unknown>> = [];
  const normalized: Array<{ item: unknown; chatId: string; self: unknown }> = [];
  const adapter = {
    channel: {
      rawClient: {
        im: {
          v1: {
            message: {
              list: async (args: { params: Record<string, unknown> }) => {
                calls.push(args.params);
                const page = pages.shift() ?? { items: [] };
                return { data: page };
              },
            },
          },
        },
      },
    },
    async apiMessageToMessage(this: unknown, item: unknown, chatId: string) {
      normalized.push({ item, chatId, self: this });
      return { id: (item as { message_id: string }).message_id, chatId };
    },
  };
  return { adapter, calls, normalized };
}

describe("listLarkThreadMessages", () => {
  it("lists the thread container newest first, normalizes through the adapter, and passes the cursor on", async () => {
    const { adapter, calls, normalized } = fakeAdapter([
      { items: [{ message_id: "om_2" }, { message_id: "om_1" }], has_more: true, page_token: "tok-1" },
      { items: [{ message_id: "om_0" }], has_more: false, page_token: "" },
    ]);
    const first = await listLarkThreadMessages(adapter, "oc_G", "omt_1", { limit: 50, direction: "backward" });
    assert.deepEqual(calls[0], {
      container_id_type: "thread",
      container_id: "omt_1",
      sort_type: "ByCreateTimeDesc",
      page_size: 50,
    });
    assert.deepEqual(first, { messages: [{ id: "om_2", chatId: "oc_G" }, { id: "om_1", chatId: "oc_G" }], nextCursor: "tok-1" });
    // Normalization runs as the adapter (it reads its own bot identity).
    assert.equal(normalized[0]!.self, adapter);
    assert.equal(normalized[0]!.chatId, "oc_G");

    const second = await listLarkThreadMessages(adapter, "oc_G", "omt_1", { limit: 50, cursor: "tok-1", direction: "backward" });
    assert.equal(calls[1]!.page_token, "tok-1");
    assert.deepEqual(second, { messages: [{ id: "om_0", chatId: "oc_G" }] });
  });

  it("fails loudly when the adapter has not connected yet", async () => {
    await assert.rejects(
      () => listLarkThreadMessages({}, "oc_G", "omt_1", { limit: 50, direction: "backward" }),
      /not initialized/,
    );
  });
});
