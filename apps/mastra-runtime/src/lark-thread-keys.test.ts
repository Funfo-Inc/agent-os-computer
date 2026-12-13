import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { migratedLarkThreadKey, migrateLarkThreadKeys } from "./lark-thread-keys.js";

type Row = { id: string; metadata: Record<string, unknown> };

/** A memory store over a fixed row list, honoring the metadata filter the migration uses. */
function fakeStorage(rows: Row[]) {
  const patches: Array<{ id: string; metadata: Record<string, unknown> }> = [];
  const memory = {
    async listThreads({ filter }: { filter: { metadata: Record<string, unknown> } }) {
      const threads = rows.filter((row) =>
        Object.entries(filter.metadata).every(([key, value]) => row.metadata[key] === value),
      );
      return { threads };
    },
    async patchThread(args: { id: string; metadata: Record<string, unknown> }) {
      patches.push(args);
      const row = rows.find((r) => r.id === args.id);
      if (row) row.metadata = args.metadata;
      return row;
    },
  };
  return { storage: { getStore: async () => memory } as never, patches, rows };
}

const lark = (id: string, key: string, chatId: string, extra: Record<string, unknown> = {}): Row => ({
  id,
  metadata: {
    channel_platform: "lark",
    channel_externalThreadId: key,
    channel_externalChannelId: chatId,
    ...extra,
  },
});

describe("migratedLarkThreadKey", () => {
  it("rewrites the legacy DM and group keys to the three-part conversation key", () => {
    assert.equal(migratedLarkThreadKey(lark("t", "oc_D", "oc_D").metadata), "lark:oc_D:");
    assert.equal(migratedLarkThreadKey(lark("t", "lark:oc_G", "oc_G").metadata), "lark:oc_G:");
  });

  it("leaves migrated rows, per-root threads and rows without a chat id alone", () => {
    assert.equal(migratedLarkThreadKey(lark("t", "lark:oc_D:", "oc_D").metadata), null);
    assert.equal(migratedLarkThreadKey(lark("t", "lark:oc_G:om_root", "oc_G").metadata), null);
    assert.equal(migratedLarkThreadKey({ channel_externalThreadId: "oc_D" }), null);
    assert.equal(migratedLarkThreadKey(null), null);
  });
});

describe("migrateLarkThreadKeys", () => {
  it("patches only legacy Lark rows, keeps their other metadata, and is idempotent", async () => {
    const { storage, patches, rows } = fakeStorage([
      lark("dm", "oc_D", "oc_D", { channel_ownerId: "agent-a" }),
      lark("group", "lark:oc_G", "oc_G"),
      lark("done", "lark:oc_X:", "oc_X"),
      { id: "slack", metadata: { channel_platform: "slack", channel_externalThreadId: "slack:D1", channel_externalChannelId: "slack:D1" } },
    ]);
    assert.equal(await migrateLarkThreadKeys(storage), 2);
    assert.deepEqual(
      patches.map((p) => [p.id, p.metadata.channel_externalThreadId]),
      [
        ["dm", "lark:oc_D:"],
        ["group", "lark:oc_G:"],
      ],
    );
    assert.equal(rows[0]?.metadata.channel_ownerId, "agent-a");
    assert.equal(rows[3]?.metadata.channel_externalThreadId, "slack:D1");
    assert.equal(await migrateLarkThreadKeys(storage), 0, "a second boot changes nothing");
  });
});
