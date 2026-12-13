/**
 * The Agent OS member a chat-app turn acts as, for a connection that reaches one
 * known person.
 *
 * WeChat only today. Its connection answers exactly the WeChat account that scanned
 * the QR code (wechat-adapter.ts), and the control plane stamps the member who
 * started that connection on it (`/api/runtime/channel-member`). Putting that member
 * on the turn (`user_id`, `user_email`) before core builds the run gives a WeChat
 * turn what web chat has: the member-only tools stay offered (member-only-tools.ts),
 * the files are the member's own folder (workspace-scope.ts), and every access check
 * runs as that member.
 *
 * Decided on 2026-11-12 over a pairing code: the connect card asks the member to
 * scan with their own WeChat, and nothing more proves it. No member (they left the
 * agent computer, lost run access to the agent, or the control plane is unreachable
 * or older) leaves the turn as before: no member, and the web-app-only tools.
 */
import type { ChannelHandler, ChannelHandlerConfig, ChannelHandlers } from "@mastra/core/channels";

import { loadEnv } from "./config.js";
import { callAgentOsApi } from "./tool-http.js";

export type ChannelMember = { userId: string; email: string | null };
export type ChannelMemberLookup = () => Promise<ChannelMember | null>;

/** A found member is rechecked every 5 minutes, a missing one every 30 seconds. */
const FOUND_TTL_MS = 5 * 60_000;
const MISSING_TTL_MS = 30_000;

const memberCache = new Map<string, { member: ChannelMember | null; checkedAt: number }>();

/** Test hook. */
export function clearChannelMemberCache(): void {
  memberCache.clear();
}

export type ChannelMemberFetch = (agentSlug: string, platform: string) => Promise<ChannelMember | null>;

/**
 * Cached lookup for one agent's connection on one platform. A failed lookup keeps
 * the last answer it had, or no member.
 */
export function channelMemberLookup(
  agentSlug: string,
  platform: string,
  fetchMember: ChannelMemberFetch = fetchChannelMember,
  now: () => number = Date.now,
): ChannelMemberLookup {
  const key = `${platform}:${agentSlug}`;
  return async () => {
    const cached = memberCache.get(key);
    const at = now();
    if (cached && at - cached.checkedAt < (cached.member ? FOUND_TTL_MS : MISSING_TTL_MS)) {
      return cached.member;
    }
    const member = await fetchMember(agentSlug, platform).catch(() => cached?.member ?? null);
    memberCache.set(key, { member, checkedAt: at });
    return member;
  };
}

async function fetchChannelMember(agentSlug: string, platform: string): Promise<ChannelMember | null> {
  const env = loadEnv();
  if (!env.agentOsApiUrl) return null;
  const response = await callAgentOsApi(`${env.agentOsApiUrl}/api/runtime/channel-member`, env.gatewaySecret, {
    tenantId: env.tenantId,
    agentSlug,
    platform,
  });
  if (!response.ok) return null;
  const body = (await response.json().catch(() => null)) as { member?: unknown } | null;
  return parseChannelMember(body?.member);
}

export function parseChannelMember(value: unknown): ChannelMember | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const userId = typeof record.userId === "string" ? record.userId.trim() : "";
  if (!userId) return null;
  const email = typeof record.email === "string" && record.email.trim() ? record.email.trim() : null;
  return { userId, email };
}

type SettableContext = { set?: (key: string, value: unknown) => void } | undefined;

/**
 * Wraps a platform's handlers so each turn carries the member before the run is
 * built, the way Agent OS conversations stamp theirs (channels.ts `agentosHandlers`).
 */
export function withChannelMember(handlers: ChannelHandlers, lookup: ChannelMemberLookup): ChannelHandlers {
  const wrap = (inner: ChannelHandlerConfig): ChannelHandlerConfig => {
    if (inner === false) return false;
    const handler: ChannelHandler = async (thread, message, defaultHandler, ctx) => {
      const requestContext = (ctx as { requestContext?: SettableContext } | undefined)?.requestContext;
      if (requestContext?.set) {
        const member = await lookup().catch(() => null);
        if (member) {
          requestContext.set("user_id", member.userId);
          if (member.email) requestContext.set("user_email", member.email);
        }
      }
      if (inner) await inner(thread, message, defaultHandler, ctx);
      else await defaultHandler(thread, message);
    };
    return handler;
  };
  return {
    ...handlers,
    onDirectMessage: wrap(handlers.onDirectMessage),
    onMention: wrap(handlers.onMention),
    onSubscribedMessage: wrap(handlers.onSubscribedMessage),
  };
}
