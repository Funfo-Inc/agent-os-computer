// Read a Lark thread container through the agent's channel adapter.
//
// Lark keeps replies posted "in thread" (スレッドで返信, `omt_…` containers)
// out of the chat container listing: `im.v1.message.list` on the chat returns
// the thread's root only. Probed on 2026-09-16: three replies and a mention
// inside a thread were absent from the chat list, while the thread list
// returned the root plus every reply. The adapter's `fetchMessages` always
// lists the chat, so this reads the thread container with the same raw client
// and normalizes each item through the adapter's own `apiMessageToMessage`,
// so items look exactly like chat-history ones (placeholders, sender ids,
// `raw.threadId`). Both are TypeScript-private on the adapter, hence the cast.

import type { HistoryPage } from "./lark-group-thread.js";

type RawListResponse = {
  data?: { items?: unknown[]; has_more?: boolean; page_token?: string };
};

type AdapterInternals = {
  channel?: {
    rawClient?: {
      im: { v1: { message: { list(args: { params: Record<string, unknown> }): Promise<RawListResponse> } } };
    };
  };
  apiMessageToMessage?: (item: unknown, chatId: string) => Promise<unknown>;
};

/** One page of a thread container, newest first, normalized like chat history. */
export async function listLarkThreadMessages(
  adapter: unknown,
  chatId: string,
  larkThreadId: string,
  options: { limit: number; cursor?: string; direction: "backward" },
): Promise<HistoryPage> {
  const internals = adapter as AdapterInternals;
  const client = internals.channel?.rawClient;
  const normalize = internals.apiMessageToMessage;
  if (!client || typeof normalize !== "function") {
    throw new Error("LarkAdapter not initialized");
  }
  const res = await client.im.v1.message.list({
    params: {
      container_id_type: "thread",
      container_id: larkThreadId,
      sort_type: options.direction === "backward" ? "ByCreateTimeDesc" : "ByCreateTimeAsc",
      page_size: options.limit,
      ...(options.cursor ? { page_token: options.cursor } : {}),
    },
  });
  const items = res.data?.items ?? [];
  const messages = await Promise.all(items.map((item) => normalize.call(adapter, item, chatId)));
  return {
    messages: messages as HistoryPage["messages"],
    ...(res.data?.has_more && res.data.page_token ? { nextCursor: res.data.page_token } : {}),
  };
}
