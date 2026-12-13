// Display names of a Lark group's members, from the chat's own member list
// (`GET /open-apis/im/v1/chats/:chat_id/members`).
//
// The group context block (lark-group-thread.ts) labels each earlier message
// with its sender, and history items only carry open ids. The directory
// lookup in lark-user-profile.ts needs contact scopes the scan-to-create
// channel app does not hold (every sender on one customer's box rendered as
// "member ou_…" on 2026-09-16); the member list needs only the chat scopes it
// already has (`im:chat:read` / `im:chat.members:read`) plus the bot's own
// membership, which a mention in the group guarantees.
//
// Best-effort and cached per app+chat: a failure logs once per cache window
// and resolves to an empty map, so labels fall back to the directory lookup
// and then a short member id. Never throws.

import { apiBase, tenantToken } from "./lark-tenant-token.js";
import { larkSecretKeys } from "./channels.js";

const MEMBERS_TTL_MS = 15 * 60_000;
const FAILURE_TTL_MS = 5 * 60_000;
const FETCH_TIMEOUT_MS = 5_000;
const PAGE_SIZE = 100;
/** Safety net on paging: 1,000 members. */
const MAX_PAGES = 10;

const EMPTY: ReadonlyMap<string, string> = new Map();
const membersCache = new Map<string, { names: ReadonlyMap<string, string>; expiresAt: number }>();

export type LarkChatMembersPage = { names: Map<string, string>; nextToken: string | null };

/**
 * Parse one page of Lark's chat-members response body. Null for API-level
 * errors (non-zero `code`) or unexpected shapes. Exported for tests.
 */
export function parseLarkChatMembersPage(json: unknown): LarkChatMembersPage | null {
  if (!json || typeof json !== "object") return null;
  const body = json as {
    code?: unknown;
    data?: { items?: unknown; has_more?: unknown; page_token?: unknown };
  };
  if (body.code !== 0 || !body.data || typeof body.data !== "object") return null;
  const names = new Map<string, string>();
  const items = Array.isArray(body.data.items) ? body.data.items : [];
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const { member_id: id, name } = item as { member_id?: unknown; name?: unknown };
    if (typeof id === "string" && id && typeof name === "string" && name.trim()) {
      names.set(id, name.trim());
    }
  }
  const nextToken =
    body.data.has_more === true && typeof body.data.page_token === "string" && body.data.page_token
      ? body.data.page_token
      : null;
  return { names, nextToken };
}

/**
 * Open id → display name for every member of the chat, via the agent's
 * channel app. Empty when the creds are missing, the app lacks the chat
 * scopes, the bot is not in the chat, or the network fails.
 */
export async function resolveLarkChatMemberNames(options: {
  agentSlug: string;
  chatId: string;
}): Promise<ReadonlyMap<string, string>> {
  try {
    const keys = larkSecretKeys(options.agentSlug);
    // Per-agent creds first, legacy global slot as fallback (channels.ts order).
    const appId = process.env[keys.appId] || process.env.LARK_APP_ID;
    const appSecret = process.env[keys.appSecret] || process.env.LARK_APP_SECRET;
    if (!appId || !appSecret) return EMPTY;

    const cacheKey = `${appId}:${options.chatId}`;
    const cached = membersCache.get(cacheKey);
    if (cached && Date.now() < cached.expiresAt) return cached.names;

    const base = apiBase(process.env[keys.domain]);
    const token = await tenantToken(base, appId, appSecret);
    const names = new Map<string, string>();
    let pageToken: string | null = null;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const url = new URL(
        `${base}/open-apis/im/v1/chats/${encodeURIComponent(options.chatId)}/members`,
      );
      url.searchParams.set("member_id_type", "open_id");
      url.searchParams.set("page_size", String(PAGE_SIZE));
      if (pageToken) url.searchParams.set("page_token", pageToken);
      const response = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      const json = (await response.json().catch(() => null)) as unknown;
      const parsed = parseLarkChatMembersPage(json);
      if (!parsed) {
        const code =
          json && typeof json === "object" ? (json as { code?: unknown }).code : undefined;
        console.warn(
          `[lark-chat-members] member list failed slug=${options.agentSlug} chat=${options.chatId} http=${response.status} code=${String(code ?? "?")} (needs im:chat:read or im:chat.members:read and the bot in the group)`,
        );
        membersCache.set(cacheKey, { names: EMPTY, expiresAt: Date.now() + FAILURE_TTL_MS });
        return EMPTY;
      }
      for (const [id, name] of parsed.names) names.set(id, name);
      pageToken = parsed.nextToken;
      if (!pageToken) break;
    }
    membersCache.set(cacheKey, { names, expiresAt: Date.now() + MEMBERS_TTL_MS });
    return names;
  } catch (err) {
    console.warn(
      `[lark-chat-members] member list errored slug=${options.agentSlug} chat=${options.chatId}: ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
    return EMPTY;
  }
}
