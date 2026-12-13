import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { canRunAgentSync } from "@/lib/agents/run-access";
import { mayReadSharedChatHistory } from "@/lib/chat/history-sharing";
import { resolveSurfaceSessionAccess } from "@/lib/chat/surface-session-access";
import type { Database } from "@/lib/supabase/types";
import type { TaskTenantRole } from "@/lib/tasks/access";

/**
 * Per-thread access role.
 *
 * `owner` = the original creator (`chat_sessions.user_id`). Allowed to
 * rename, pin, delete, and manage shares.
 *
 * `viewer` = a tenant member who has been granted access via
 * `chat_session_shares`. Can read messages and POST new turns (which are
 * routed to the runtime under the owner's `resourceId`), but cannot
 * mutate the session row itself. Read-only threads — channel mirrors and
 * surface sessions — also resolve as `viewer`; what stops a turn there is
 * `channelPlatform` / `runSurface`, not the role.
 *
 * `reader` = the agent's owner, reading another person's chat under the
 * agent's "Share chat history" switch (history-sharing.ts). Read-only, and
 * only ever returned to a caller that asked for it with `allowOwnerHistory`,
 * so no write path can admit one by accident.
 */
export type SessionRole = "owner" | "viewer" | "reader";

export type SessionAccess<Role extends SessionRole = SessionRole> = {
  sessionId: string;
  tenantId: string;
  agentId: string;
  agentSlug: string;
  /**
   * `chat_sessions.user_id`. Null only for channel-mirror threads, which
   * have no Agent OS owner (the human side is an external platform user).
   */
  ownerUserId: string | null;
  /**
   * The value to use as `memory.resource` when talking to Mastra —
   * regardless of who's calling — so a single memory thread per
   * `(threadId, resource)` survives across viewers. For web-chat threads
   * this is the owner's user id; for channel-mirror threads it's the
   * channel resource id (e.g. `lark:<open_id>`).
   */
  memoryResourceId: string;
  /**
   * `chat_sessions.channel_platform` — non-null marks a channel-mirror
   * thread (Lark etc.): workspace-visible, read-only from the web UI.
   */
  channelPlatform: string | null;
  /**
   * Non-null marks a *surface* session — the owner-less thread a background
   * run executed in, named by the run's `trigger_kind` (`feed_channel`,
   * `project_topic`, `project_artifact`, `task_mention`, `app_action`).
   * Read-only like a channel mirror, and for the same reason: the
   * conversation belongs to the surface the agent was mentioned in, so a
   * reply typed here would reach nobody. See `surface-session-access.ts`.
   */
  runSurface: string | null;
  role: Role;
  title: string | null;
};

type SessionAccessInput = {
  sessionId: string;
  tenantId: string;
  userId: string;
  /**
   * The caller's role for agents explicitly shared with admins. It never
   * grants access to private conversations or task discussions.
   */
  tenantRole?: TaskTenantRole;
};

type SessionAccessResult<Role extends SessionRole> =
  | { ok: true; access: SessionAccess<Role> }
  | { ok: false; status: 403 | 404 | 500; error: string };

type SessionAgentRow = {
  id: string;
  slug: string;
  run_visibility: string | null;
  owner_user_id: string | null;
  chat_history_shared_at: string | null;
};

type SessionRow = {
  id: string;
  tenant_id: string;
  user_id: string | null;
  agent_id: string;
  title: string | null;
  created_at: string | null;
  channel_platform: string | null;
  channel_resource_id: string | null;
  agents: SessionAgentRow | SessionAgentRow[] | null;
};

/**
 * Error body the chat routes return when the session exists in this
 * workspace but the caller was never granted access to it. Distinct from
 * "session not found" on purpose — the client keys off it to render a
 * "not shared with you" thread instead of a live composer.
 */
export const SESSION_ACCESS_DENIED_ERROR = "you don't have access to this conversation";

/**
 * Resolve the caller's access to a chat session.
 *
 * Returns:
 *   - `{ ok: true, access }` when the caller is owner or has a
 *     `chat_session_shares` row pointing at them — or, for an owner-less
 *     *surface* session (a background run's thread), when they belong to the
 *     audience of the surface that started it.
 *   - `{ ok: false, status, error }` for the standard not-found / not-
 *     allowed shapes the chat routes return today. Routes can forward
 *     `status` straight to `NextResponse.json`.
 *
 * The check is tenant-scoped: a session that exists in a different
 * tenant returns 404, not 403, so we don't leak existence across
 * workspaces.
 *
 * WITHIN the caller's own tenant the two cases are told apart: a session
 * that exists but carries no owner/share grant for the caller answers 403
 * (`SESSION_ACCESS_DENIED_ERROR`), while a session id that resolves to no
 * row at all stays 404. The client cannot function without that split —
 * every thread id is a client-minted UUIDv4, so "404 on a thread id in the
 * URL" is also what a brand-new, not-yet-sent thread looks like. Collapsing
 * both into 404 is what let a shared-but-unauthorized link render as a
 * writable draft. The disclosure is bounded: the caller already holds the
 * UUID (someone handed them the link), it is scoped to their own
 * workspace, and no session content, title, or owner is returned with it.
 */
export async function getSessionAccess(
  admin: SupabaseClient<Database>,
  input: SessionAccessInput & { allowOwnerHistory?: false },
): Promise<SessionAccessResult<"owner" | "viewer">>;
/**
 * `allowOwnerHistory` also admits the agent's owner under the agent's "Share
 * chat history" switch, as a `reader`. Opt-in, and for READ paths only (the
 * transcript, its attachments, its trace, `agent_thread_fetch`). The overload
 * above is what every other caller gets: its result cannot be a `reader`, so
 * a route that sends a turn, answers an approval or changes the session
 * cannot let one through — the compiler refuses before the 403 has to.
 */
export async function getSessionAccess(
  admin: SupabaseClient<Database>,
  input: SessionAccessInput & { allowOwnerHistory: boolean },
): Promise<SessionAccessResult<SessionRole>>;
export async function getSessionAccess(
  admin: SupabaseClient<Database>,
  input: SessionAccessInput & { allowOwnerHistory?: boolean },
): Promise<SessionAccessResult<SessionRole>> {
  const session = await admin
    .from("chat_sessions")
    .select(
      "id, tenant_id, user_id, agent_id, title, created_at, channel_platform, channel_resource_id, agents ( id, slug, run_visibility, owner_user_id, chat_history_shared_at )",
    )
    .eq("id", input.sessionId)
    .eq("tenant_id", input.tenantId)
    .maybeSingle<SessionRow>();
  if (session.error) {
    return { ok: false, status: 500, error: session.error.message };
  }
  if (!session.data) {
    return { ok: false, status: 404, error: "session not found" };
  }

  const agentRel = session.data.agents;
  const agent = Array.isArray(agentRel) ? agentRel[0] : agentRel;
  if (!agent?.slug || !agent.id) {
    return { ok: false, status: 500, error: "agent missing for session" };
  }

  // Channel-mirror threads (Lark etc.) have no Agent OS owner, so there is no
  // `user_id` to compare the caller against — the AGENT decides instead.
  //
  // This used to grant every member of the workspace a viewer role outright,
  // reasoning that a conversation with no Agent OS owner belongs to the
  // workspace. That skipped the one access field the row does carry: a
  // channel mirror on a PRIVATE agent was readable by members who cannot run
  // that agent, which on one agent computer meant all nine channel conversations — the
  // owner's LINE DMs, an accounting specialist's threads — were open to every
  // member, each with an intended audience of one or two. The web UI made it
  // four clicks: the agent is listed, its page opens, and its Run history tab
  // lists the transcripts — none of those steps consulted run access.
  //
  // So the agent's own run access is the rule, exactly as it is for chatting
  // with that agent: owner, an `agent_members` grantee, `public`, or the
  // admins tier. `memoryResourceId` is the channel resource the runtime stored
  // the transcript under — NOT a user id.
  //
  // Surface sessions (below) deliberately keep asking their surface instead:
  // a run started by an @mention in a group you belong to is part of that
  // group's conversation, and hiding the agent's reply from the people who
  // watched it get mentioned would be the wrong answer.
  if (session.data.channel_platform) {
    if (!session.data.channel_resource_id) {
      return { ok: false, status: 500, error: "channel session missing resource id" };
    }
    // `canRunAgentSync` is the same rule the agents listing and the chat run
    // path apply; only the explicit-grant lookup is ours to do, and only when
    // the cheap answers (public, or the caller IS the owner) haven't settled it.
    const visibility = agent.run_visibility ?? "public";
    let grantedAgentIds: Set<string> | undefined;
    if (visibility !== "public" && agent.owner_user_id !== input.userId) {
      const grant = await admin
        .from("agent_members")
        .select("user_id")
        .eq("agent_id", agent.id)
        .eq("user_id", input.userId)
        .maybeSingle();
      if (grant.error) {
        return { ok: false, status: 500, error: grant.error.message };
      }
      if (grant.data) grantedAgentIds = new Set([agent.id]);
    }
    const mayRunAgent = canRunAgentSync(
      {
        id: agent.id,
        run_visibility: agent.run_visibility,
        owner_user_id: agent.owner_user_id,
      },
      input.userId,
      grantedAgentIds,
      input.tenantRole ?? null,
    );
    if (!mayRunAgent) {
      return { ok: false, status: 403, error: SESSION_ACCESS_DENIED_ERROR };
    }
    return {
      ok: true,
      access: {
        sessionId: session.data.id,
        tenantId: session.data.tenant_id,
        agentId: agent.id,
        agentSlug: agent.slug,
        ownerUserId: null,
        memoryResourceId: session.data.channel_resource_id,
        channelPlatform: session.data.channel_platform,
        runSurface: null,
        role: "viewer",
        title: session.data.title,
      },
    };
  }

  // A non-channel session with no owner is a *surface* session: the thread a
  // background run executed in, which belongs to the feed group / topic /
  // artifact / task the agent was mentioned in. There is no `user_id` to
  // compare the caller against, so the surface decides — both whether they
  // may read it and which memory resource it lives under.
  if (!session.data.user_id) {
    const surface = await resolveSurfaceSessionAccess(admin, {
      sessionId: session.data.id,
      tenantId: session.data.tenant_id,
      userId: input.userId,
      tenantRole: input.tenantRole,
    });
    // No backing run, an unreadable surface, or a caller outside its
    // audience: 404 either way, so a private surface's existence stays
    // undisclosed. (A truly ownerless, run-less session is a data anomaly —
    // same answer, nothing here to ask for access to.)
    if (!surface) {
      return { ok: false, status: 404, error: "session not found" };
    }
    return {
      ok: true,
      access: {
        sessionId: session.data.id,
        tenantId: session.data.tenant_id,
        agentId: agent.id,
        agentSlug: agent.slug,
        ownerUserId: null,
        memoryResourceId: surface.memoryResourceId,
        channelPlatform: null,
        runSurface: surface.triggerKind,
        role: "viewer",
        title: session.data.title,
      },
    };
  }

  const ownerUserId = session.data.user_id;
  if (ownerUserId === input.userId) {
    return {
      ok: true,
      access: {
        sessionId: session.data.id,
        tenantId: session.data.tenant_id,
        agentId: agent.id,
        agentSlug: agent.slug,
        ownerUserId,
        memoryResourceId: ownerUserId,
        channelPlatform: null,
        runSurface: null,
        role: "owner",
        title: session.data.title,
      },
    };
  }

  const share = await admin
    .from("chat_session_shares")
    .select("user_id")
    .eq("session_id", session.data.id)
    .eq("user_id", input.userId)
    .maybeSingle();
  if (share.error) {
    return { ok: false, status: 500, error: share.error.message };
  }
  if (!share.data) {
    // The agent's owner, reading under "Share chat history": the chat started
    // after the switch went on, so the person saw the notice. The transcript
    // lives under the chat owner's memory resource, same as for a viewer.
    if (
      input.allowOwnerHistory &&
      mayReadSharedChatHistory(
        agent,
        {
          user_id: ownerUserId,
          created_at: session.data.created_at,
          channel_platform: session.data.channel_platform,
        },
        input.userId,
      )
    ) {
      return {
        ok: true,
        access: {
          sessionId: session.data.id,
          tenantId: session.data.tenant_id,
          agentId: agent.id,
          agentSlug: agent.slug,
          ownerUserId,
          memoryResourceId: ownerUserId,
          channelPlatform: null,
          runSurface: null,
          role: "reader",
          title: session.data.title,
        },
      };
    }
    // Exists in this workspace, owned by someone else, never shared with
    // the caller — the "someone pasted me a thread link" case. See the
    // 403-vs-404 note on this function.
    return { ok: false, status: 403, error: SESSION_ACCESS_DENIED_ERROR };
  }

  return {
    ok: true,
    access: {
      sessionId: session.data.id,
      tenantId: session.data.tenant_id,
      agentId: agent.id,
      agentSlug: agent.slug,
      ownerUserId,
      memoryResourceId: ownerUserId,
      channelPlatform: null,
      runSurface: null,
      role: "viewer",
      title: session.data.title,
    },
  };
}

/**
 * Bulk lookup variant for sidebar listing. Returns the set of session
 * ids in `sessionIds` that the caller has *any* access to (owner OR
 * viewer). Owner check is implicit at the caller (they already filtered
 * on `user_id = me`); this helper specifically returns the viewer
 * intersection so the list endpoint can union them in.
 */
export async function loadViewerSessionIds(
  admin: SupabaseClient<Database>,
  input: { userId: string },
): Promise<string[]> {
  const { data, error } = await admin
    .from("chat_session_shares")
    .select("session_id")
    .eq("user_id", input.userId);
  if (error || !data) return [];
  const out = new Set<string>();
  for (const row of data) {
    const id = (row as { session_id?: string | null }).session_id;
    if (typeof id === "string") out.add(id);
  }
  return Array.from(out);
}

/**
 * Returns the set of session ids (from `sessionIds`) that have at least
 * one share row. Used by `GET /api/chat/sessions` to populate the
 * `is_shared` flag for owner-listed rows without an N+1 lookup.
 */
export async function loadSharedSessionIds(
  admin: SupabaseClient<Database>,
  sessionIds: string[],
): Promise<Set<string>> {
  const out = new Set<string>();
  if (sessionIds.length === 0) return out;
  const { data, error } = await admin
    .from("chat_session_shares")
    .select("session_id")
    .in("session_id", sessionIds);
  if (error || !data) return out;
  for (const row of data) {
    const id = (row as { session_id?: string | null }).session_id;
    if (typeof id === "string") out.add(id);
  }
  return out;
}
