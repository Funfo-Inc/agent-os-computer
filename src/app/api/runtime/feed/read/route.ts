import { NextResponse, type NextRequest } from "next/server";

import { NO_STORE } from "@/lib/api/feed";
import {
  authorizeRuntimeFeedAgent,
  runtimeAgentGroupAccess,
  runtimeFeedError,
} from "@/lib/api/runtime-feed";
import { stringValue } from "@/lib/api/runtime-agent-auth";
import {
  commentCursor,
  isMessageId,
  olderThanCursorFilter,
  parseCommentCursor,
} from "@/lib/discussion/comment-pagination";
import { fileTokensToAgentText } from "@/lib/discussion/file-tokens";
import { GROUP_READ_GRANT_IDS, agentReachesGroup } from "@/lib/feed/agent-groups";
import { ensureDefaultFeedChannel } from "@/lib/feed/channels";
import { loadWorkspaceDirectory } from "@/lib/feed/directory";
import { directoryNameMap } from "@/lib/projects/directory";
import { mentionsToPlainText } from "@/lib/projects/mentions";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { FeedChannelRow } from "@/lib/supabase/types";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

/**
 * POST /api/runtime/feed/read
 *
 * Runtime-only callback behind the `group_read` agent tool (`feed_read`
 * before runtime 0.123.0): list the groups the calling agent can see, and
 * optionally a page of one group's messages (docs/plans/hq-channels.md,
 * amendment §3). Read-only.
 *
 * "Can see" is `agentReachesGroup` (feed/agent-groups.ts): the groups the
 * agent was added to, every public group when it carries `group_read` as a
 * manual grant, and a members-only group only on behalf of someone in it. A
 * group outside that reads as nonexistent, matching what non-member humans
 * see.
 *
 * Paging is keyset on `(created_at, id)`, newest first, the same cursor the
 * discussion routes use: a page is the `limit` newest messages older than
 * `before`, returned oldest-first with `next_before` pointing past its oldest
 * row. `since` bounds the window from below, so an agent summarizing a day
 * pages until `has_more` is false. `threadId` narrows the stream to one
 * thread (any message in it resolves to its root). Runtimes that predate
 * paging send none of these and read the first page exactly as before.
 *
 * Body: { tenantId, agentSlug, channelSlug?, limit?, since?, before?, threadId? }
 */

const DEFAULT_MESSAGE_LIMIT = 20;
const MAX_MESSAGE_LIMIT = 100;

export async function POST(request: NextRequest) {
  const payload = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const authorized = await authorizeRuntimeFeedAgent(request, payload);
  if (!authorized.ok) return authorized.response;
  const { tenantId } = authorized.actor;

  const channelSlug = stringValue(payload?.channelSlug)?.replace(/^#/, "") ?? null;
  const limit = messageLimit(payload?.limit);

  const sinceRaw = stringValue(payload?.since);
  const since = sinceRaw ? isoTimestamp(sinceRaw) : null;
  if (sinceRaw && !since) {
    return runtimeFeedError(
      `'since' must be an ISO 8601 time like 2026-09-24T00:00:00+09:00 (got '${sinceRaw}')`,
      400,
    );
  }
  const beforeRaw = stringValue(payload?.before);
  const before = beforeRaw ? parseCommentCursor(beforeRaw) : null;
  if (beforeRaw && !before) {
    return runtimeFeedError(
      "'before' must be the next_before value from a previous page, passed back unchanged",
      400,
    );
  }
  const threadId = stringValue(payload?.threadId);
  if (threadId && !isMessageId(threadId)) {
    return runtimeFeedError(
      `'thread_id' must be a message_id from a previous read (got '${threadId}')`,
      400,
    );
  }

  const admin = supabaseAdmin();
  await ensureDefaultFeedChannel(admin, tenantId);
  const { data: channelData, error: channelError } = await admin
    .from("feed_channels")
    .select("*")
    .eq("tenant_id", tenantId)
    .is("archived_at", null)
    .order("is_default", { ascending: false })
    .order("slug", { ascending: true });
  if (channelError) return runtimeFeedError(channelError.message, 500);
  const reach = await runtimeAgentGroupAccess(admin, authorized.actor, GROUP_READ_GRANT_IDS);
  const channels = ((channelData ?? []) as FeedChannelRow[]).filter((channel) =>
    agentReachesGroup(channel, reach),
  );

  const channelsPayload = channels.map((channel) => ({
    slug: channel.slug,
    name: channel.name,
    purpose: channel.purpose,
    is_default: channel.is_default,
    last_message_at: channel.last_message_at,
    visibility: channel.visibility,
  }));

  if (!channelSlug) {
    return NextResponse.json(
      { channels: channelsPayload, channel: null, messages: [], has_more: false, next_before: null },
      { headers: NO_STORE },
    );
  }

  const channel = channels.find((row) => row.slug === channelSlug) ?? null;
  if (!channel) {
    return runtimeFeedError(
      `group '${channelSlug}' not found — pick a slug from the groups list`,
      404,
    );
  }

  // Any message in the thread names it; the stream is keyed on the root.
  let threadRootId: string | null = null;
  if (threadId) {
    const { data: anchor, error: anchorError } = await admin
      .from("feed_messages")
      .select("id, parent_id")
      .eq("tenant_id", tenantId)
      .eq("channel_id", channel.id)
      .eq("id", threadId)
      .maybeSingle();
    if (anchorError) return runtimeFeedError(anchorError.message, 500);
    if (!anchor) {
      return runtimeFeedError(`message '${threadId}' not found in #${channel.slug}`, 404);
    }
    threadRootId = anchor.parent_id ?? anchor.id;
  }

  let query = admin
    .from("feed_messages")
    .select(
      "id, parent_id, author_id, agent_id, body, created_at, agent:agents!feed_messages_agent_id_fkey(slug, name)",
    )
    .eq("tenant_id", tenantId)
    .eq("channel_id", channel.id);
  if (since) query = query.gte("created_at", since);
  // Both filters are `.or()` trees, so a thread page nests them under one
  // `and` rather than stacking two `or` params. Ids are UUID-checked above
  // and the cursor by parseCommentCursor — nothing here can splice a clause.
  const threadFilter = threadRootId ? `id.eq.${threadRootId},parent_id.eq.${threadRootId}` : null;
  const cursorFilter = before ? olderThanCursorFilter(before) : null;
  if (threadFilter && cursorFilter) {
    query = query.or(`and(or(${threadFilter}),or(${cursorFilter}))`);
  } else if (threadFilter || cursorFilter) {
    query = query.or((threadFilter ?? cursorFilter)!);
  }
  // One extra row says whether an older page exists without a count query.
  const { data: messageData, error: messageError } = await query
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(limit + 1);
  if (messageError) return runtimeFeedError(messageError.message, 500);

  type MessageRow = {
    id: string;
    parent_id: string | null;
    author_id: string | null;
    agent_id: string | null;
    body: string;
    created_at: string;
    agent?: { slug: string; name: string } | { slug: string; name: string }[] | null;
  };
  const newestFirst = (messageData ?? []) as MessageRow[];
  const hasMore = newestFirst.length > limit;
  const page = newestFirst.slice(0, limit);
  const oldest = page.at(-1);
  const rows = page.reverse();

  // Same rendering the kickoff prompt uses: mention tokens become `@Name`,
  // attachment tokens become explicit file references the agent can act on.
  const names = directoryNameMap(
    await loadWorkspaceDirectory(admin, tenantId).catch(() => ({ people: [], agents: [] })),
  );

  return NextResponse.json(
    {
      channels: channelsPayload,
      channel: {
        slug: channel.slug,
        name: channel.name,
        purpose: channel.purpose,
        is_default: channel.is_default,
        last_message_at: channel.last_message_at,
        visibility: channel.visibility,
      },
      messages: rows.map((row) => {
        const agent = Array.isArray(row.agent) ? row.agent[0] : row.agent;
        return {
          message_id: row.id,
          parent_id: row.parent_id,
          author: agent
            ? { kind: "agent", slug: agent.slug, name: agent.name }
            : {
                kind: "person",
                slug: null,
                name: (row.author_id && names.get(`user:${row.author_id}`)) || "an agent computer member",
              },
          body: fileTokensToAgentText(mentionsToPlainText(row.body, names)),
          created_at: row.created_at,
        };
      }),
      has_more: hasMore,
      next_before: hasMore && oldest ? commentCursor(oldest) : null,
    },
    { headers: NO_STORE },
  );
}

function messageLimit(value: unknown): number {
  const parsed = typeof value === "number" ? Math.floor(value) : Number.parseInt(String(value ?? ""), 10);
  if (!Number.isFinite(parsed) || parsed < 1) return DEFAULT_MESSAGE_LIMIT;
  return Math.min(parsed, MAX_MESSAGE_LIMIT);
}

/** Any time `Date` parses, as UTC ISO — the one shape the `gte` filter gets. */
function isoTimestamp(value: string): string | null {
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}
