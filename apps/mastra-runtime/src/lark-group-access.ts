// Can this agent's Lark bot read the groups it is in?
//
// A scan-to-create app can't request `im:message.group_msg`, so a bot added to
// a group sees only messages that @-mention it until a Lark admin grants the
// scope by hand — and nothing told anyone (2026-10-11: a customer's 入金 bot sat
// in three groups without it; reports posted without an @ never reached the
// agent). The agent page asks this to show "can't read group messages" with the
// console link that pre-selects the permission.
//
// Two calls with the app's own tenant token, both within the scopes every
// scan-to-create app already holds: `GET im/v1/chats` lists the groups the bot
// is a member of, then one `GET im/v1/messages` on a group answers the question
// the same way the group-context feature would (code 0 = readable, 230027 =
// missing scope). Probing beats reading the scope list: it is what the feature
// actually depends on. Never throws; cached per app.

import { apiBase, tenantToken } from "./lark-tenant-token.js";
import { larkAppLinks } from "./lark-group-thread.js";

export type LarkGroupAccess = {
  /** Groups the bot is a member of, as Lark lists them. */
  groups: Array<{ chatId: string; name: string }>;
  /** More groups exist than were listed. */
  groupsTruncated: boolean;
  /**
   * true: Lark returned a group's history. false: Lark refused it for the
   * missing scope. null: nothing to check (no groups) or the check failed.
   */
  canReadGroupMessages: boolean | null;
  consoleUrl: string | null;
  grantUrl: string | null;
  /** Why the check could not answer, when it couldn't. */
  error: string | null;
  checkedAt: string;
};

export type LarkGroupAccessDeps = {
  fetch?: typeof fetch;
  /** The app's tenant token; defaults to lark-attachments' cached mint. */
  token?: () => Promise<string>;
  now?: () => number;
};

const MAX_GROUPS = 100;
const PAGE_SIZE = 50;
const CACHE_TTL_MS = 5 * 60_000;
const FAILURE_TTL_MS = 60_000;
const cache = new Map<string, { value: LarkGroupAccess; expiresAt: number }>();

/** Test seam. */
export function resetLarkGroupAccessCacheForTests(): void {
  cache.clear();
}

type LarkJson = { code?: number; msg?: string; data?: Record<string, unknown> } | null;

export async function fetchLarkGroupAccess(
  input: { appId: string; appSecret: string; brand: string | undefined; refresh?: boolean },
  deps: LarkGroupAccessDeps = {},
): Promise<LarkGroupAccess> {
  const now = deps.now ?? (() => Date.now());
  const cached = cache.get(input.appId);
  if (!input.refresh && cached && now() < cached.expiresAt) return cached.value;

  const doFetch = deps.fetch ?? fetch;
  const base = apiBase(input.brand);
  const links = larkAppLinks(input.brand, input.appId);
  const result: LarkGroupAccess = {
    groups: [],
    groupsTruncated: false,
    canReadGroupMessages: null,
    ...links,
    error: null,
    checkedAt: new Date(now()).toISOString(),
  };

  try {
    const token = await (deps.token ?? (() => tenantToken(base, input.appId, input.appSecret)))();
    const get = async (pathAndQuery: string): Promise<{ status: number; json: LarkJson }> => {
      const response = await doFetch(`${base}${pathAndQuery}`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(10_000),
      });
      return { status: response.status, json: (await response.json().catch(() => null)) as LarkJson };
    };

    let pageToken: string | undefined;
    for (;;) {
      const query = new URLSearchParams({ page_size: String(PAGE_SIZE) });
      if (pageToken) query.set("page_token", pageToken);
      const { status, json } = await get(`/open-apis/im/v1/chats?${query}`);
      if (json?.code !== 0) throw new Error(`listing groups failed: ${json?.code ?? status} ${json?.msg ?? ""}`.trim());
      const items = (json.data?.items as Array<{ chat_id?: string; name?: string; chat_mode?: string }>) ?? [];
      for (const item of items) {
        if (!item.chat_id || item.chat_mode === "p2p") continue;
        result.groups.push({ chatId: item.chat_id, name: item.name ?? "" });
      }
      pageToken = json.data?.has_more ? String(json.data.page_token ?? "") || undefined : undefined;
      if (!pageToken) break;
      if (result.groups.length >= MAX_GROUPS) {
        result.groupsTruncated = true;
        break;
      }
    }
    result.groups = result.groups.slice(0, MAX_GROUPS);

    const probe = result.groups[0];
    if (probe) {
      const query = new URLSearchParams({
        container_id_type: "chat",
        container_id: probe.chatId,
        page_size: "1",
      });
      const { status, json } = await get(`/open-apis/im/v1/messages?${query}`);
      if (json?.code === 0) result.canReadGroupMessages = true;
      else if (json?.code === 230027) result.canReadGroupMessages = false;
      else result.error = `reading a group failed: ${json?.code ?? status} ${json?.msg ?? ""}`.trim();
    }
  } catch (err) {
    result.error = err instanceof Error ? err.message : String(err);
  }

  if (result.error) console.warn(`[lark-group-access] app ${input.appId}: ${result.error}`);
  cache.set(input.appId, { value: result, expiresAt: now() + (result.error ? FAILURE_TTL_MS : CACHE_TTL_MS) });
  return result;
}
