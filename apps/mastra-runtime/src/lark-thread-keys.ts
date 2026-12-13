// One-time rewrite of Lark channel memory-thread keys to the core 1.75 shape.
//
// Core finds a channel conversation's memory thread by its
// `channel_externalThreadId` metadata. Through core 1.36 a Lark DM was keyed by
// its bare chat id (`oc_…`) and a group by our `lark:{chatId}`; both are now
// `lark:{chatId}:` (lark-group-thread.ts `larkConversationThreadId`), because
// core 1.75 decodes the key back into a Lark thread to post a reply for runs
// that had no inbound message (a web approval, a scheduled run) and the adapter
// rejects anything that isn't three parts. Without this, every existing Lark DM
// and group would start over in a fresh thread on the first message after the
// upgrade.
//
// Runs at boot before the agents (and their channels) are built. Idempotent:
// rows already on the new key, and per-root thread keys, are left alone.
// Rolling back to a 1.36 image afterwards starts fresh threads again (the
// rewritten rows keep their history; they just stop matching).

import type { MastraCompositeStore } from "@mastra/core/storage";

import { larkConversationThreadId } from "./lark-group-thread.js";

type ThreadMetadata = Record<string, unknown> | null | undefined;

/** The new key for a legacy Lark row, or null when the row needs no rewrite. */
export function migratedLarkThreadKey(metadata: ThreadMetadata): string | null {
  const key = metadata?.channel_externalThreadId;
  const chatId = metadata?.channel_externalChannelId;
  if (typeof key !== "string" || typeof chatId !== "string" || !chatId) return null;
  if (key !== chatId && key !== `lark:${chatId}`) return null;
  return larkConversationThreadId(chatId);
}

type KeyStore = {
  listThreads(args: {
    filter: { metadata: Record<string, unknown> };
    perPage: false;
  }): Promise<{ threads: Array<{ id: string; metadata?: ThreadMetadata }> }>;
  patchThread(args: { id: string; metadata: Record<string, unknown> }): Promise<unknown>;
};

/** Rewrite every legacy Lark key in the memory store. Returns how many rows changed. */
export async function migrateLarkThreadKeys(storage: Pick<MastraCompositeStore, "getStore">): Promise<number> {
  const memory = (await storage.getStore("memory")) as KeyStore | undefined;
  if (!memory) return 0;
  const { threads } = await memory.listThreads({
    filter: { metadata: { channel_platform: "lark" } },
    perPage: false,
  });
  let rewritten = 0;
  for (const thread of threads) {
    const next = migratedLarkThreadKey(thread.metadata);
    if (!next) continue;
    await memory.patchThread({
      id: thread.id,
      metadata: { ...(thread.metadata ?? {}), channel_externalThreadId: next },
    });
    rewritten += 1;
  }
  return rewritten;
}
