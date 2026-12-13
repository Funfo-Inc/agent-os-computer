import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import {
  appActionMemoryResource,
  artifactMemoryResource,
  feedMemoryResource,
  ticketMemoryResource,
  topicMemoryResource,
} from "@/lib/discussion/memory-resources";
import { isMembersChannel } from "@/lib/feed/visibility";
import { isArtifactAnchorKind } from "@/lib/projects/artifact-anchors";
import type { Database } from "@/lib/supabase/types";
import { canAccessTicket, type TaskTenantRole } from "@/lib/tasks/access";

/**
 * Read access to a *surface* session — the owner-less `chat_sessions` row a
 * background run executes in.
 *
 * A run started by an `@mention` in a feed group, a project topic, an
 * artifact's discussion or a task's discussion (and an app action) belongs to
 * that surface, not to a person: the engine creates its session with
 * `user_id: null` on purpose, so it never shows up in anyone's chat sidebar
 * (`src/lib/discussion/agent-runs.ts`). The side effect was that its
 * transcript was unreadable by *everyone*, including the person whose mention
 * started the run: `getSessionAccess` had no owner to compare the caller
 * against and answered 404, which the agent's Background runs tab rendered as
 * "only the task's creator can read this".
 *
 * So the answer comes from the surface instead. The backing run row names it
 * (`trigger_kind` + `metadata`), which gives both halves of what a reader
 * needs:
 *
 *   - **may they read it** — the same membership that governs the surface's
 *     own messages, so a private project's discussion can't be read through
 *     an agent's run log; and
 *   - **where to read it from** — the Mastra memory resource the run stored
 *     the thread under, which is the anchor's, never a user id.
 *
 * Read-only by construction: the caller never becomes an owner, and the chat
 * routes refuse turns on a session that resolves through here — a reply
 * belongs in the discussion the agent was mentioned in.
 */

type SurfaceRunRow = {
  trigger_kind: string | null;
  metadata: unknown;
};

export type SurfaceSessionAccess = {
  /** The run surface that owns the session — `feed_channel`, `project_topic`, … */
  triggerKind: string;
  /** The Mastra resource the surface stored this thread under. */
  memoryResourceId: string;
};

/** Trigger kinds whose runs execute in an owner-less surface session. */
const SURFACE_TRIGGER_KINDS = [
  "feed_channel",
  "project_topic",
  "project_artifact",
  "task_mention",
  "app_action",
] as const;

function metadataBlock(metadata: unknown, key: string): Record<string, unknown> | null {
  if (!metadata || typeof metadata !== "object") return null;
  const block = (metadata as Record<string, unknown>)[key];
  if (!block || typeof block !== "object") return null;
  return block as Record<string, unknown>;
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** The `project_members` row `projectCapabilitiesForUser().canRead` keys on. */
async function isProjectMember(
  admin: SupabaseClient<Database>,
  tenantId: string,
  projectId: string,
  userId: string,
): Promise<boolean> {
  const { data } = await admin
    .from("project_members")
    .select("role")
    .eq("tenant_id", tenantId)
    .eq("project_id", projectId)
    .eq("member_kind", "user")
    .eq("user_id", userId)
    .maybeSingle();
  return Boolean(data);
}

/**
 * The audience rule `resolveFeedChannelView` enforces, from the one module that
 * defines it — a public group is the whole workspace, a members group is its
 * `feed_channel_members` set. Shared rather than restated: these two readers
 * disagreeing is a private group's transcript served to the workspace.
 */
async function canReadFeedChannel(
  admin: SupabaseClient<Database>,
  tenantId: string,
  channelId: string,
  userId: string,
): Promise<boolean> {
  const { data: channel } = await admin
    .from("feed_channels")
    .select("id, visibility")
    .eq("tenant_id", tenantId)
    .eq("id", channelId)
    .maybeSingle<{ id: string; visibility: string | null }>();
  if (!channel) return false;
  if (!isMembersChannel(channel)) return true;

  const { data: member } = await admin
    .from("feed_channel_members")
    .select("role")
    .eq("tenant_id", tenantId)
    .eq("channel_id", channelId)
    .eq("member_kind", "user")
    .eq("user_id", userId)
    .maybeSingle();
  return Boolean(member);
}

/**
 * Resolve the caller's read access to an owner-less session, or null when
 * there is none to grant — no backing run, an unrecognized surface, metadata
 * too thin to locate the anchor, or a caller outside the anchor's audience.
 * Every null answers as the 404 the session-access helper already returns, so
 * a private surface's existence isn't disclosed by the difference.
 *
 * Tenant roles never bypass the surface's audience.
 */
export async function resolveSurfaceSessionAccess(
  admin: SupabaseClient<Database>,
  input: {
    sessionId: string;
    tenantId: string;
    userId: string;
    tenantRole?: TaskTenantRole;
  },
): Promise<SurfaceSessionAccess | null> {
  // Newest run wins: every run in a surface session shares one anchor (the
  // session is per anchor+agent), so any of them names the same resource.
  const { data } = await admin
    .from("background_agent_runs")
    .select("trigger_kind, metadata")
    .eq("tenant_id", input.tenantId)
    .eq("session_id", input.sessionId)
    .in("trigger_kind", SURFACE_TRIGGER_KINDS as unknown as string[])
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle<SurfaceRunRow>();
  const triggerKind = data?.trigger_kind ?? null;
  if (!triggerKind) return null;

  const meta = metadataBlock(data?.metadata, triggerKind);
  if (!meta) return null;
  const granted = (memoryResourceId: string): SurfaceSessionAccess => ({
    triggerKind,
    memoryResourceId,
  });

  switch (triggerKind) {
    case "feed_channel": {
      const channelId = str(meta.channel_id);
      if (!channelId) return null;
      if (!(await canReadFeedChannel(admin, input.tenantId, channelId, input.userId))) {
        return null;
      }
      return granted(feedMemoryResource(channelId));
    }
    case "project_topic": {
      const projectId = str(meta.project_id);
      const topicId = str(meta.topic_id);
      if (!projectId || !topicId) return null;
      if (!(await isProjectMember(admin, input.tenantId, projectId, input.userId))) return null;
      return granted(topicMemoryResource(topicId));
    }
    case "project_artifact": {
      const projectId = str(meta.project_id);
      const anchorKind = meta.anchor_kind;
      const anchorRef = str(meta.anchor_ref);
      if (!projectId || !anchorRef || !isArtifactAnchorKind(anchorKind)) return null;
      if (!(await isProjectMember(admin, input.tenantId, projectId, input.userId))) return null;
      return granted(artifactMemoryResource(projectId, anchorKind, anchorRef));
    }
    case "app_action": {
      const projectId = str(meta.project_id);
      const appPath = str(meta.app_path);
      if (!projectId || !appPath) return null;
      if (!(await isProjectMember(admin, input.tenantId, projectId, input.userId))) return null;
      return granted(appActionMemoryResource(projectId, appPath));
    }
    case "task_mention": {
      const ticketId = str(meta.ticket_id);
      if (!ticketId) return null;
      const access = await canAccessTicket({
        admin,
        tenantId: input.tenantId,
        ticketId,
        userId: input.userId,
        role: input.tenantRole ?? "member",
      }).catch(() => null);
      if (!access?.allowed) return null;
      return granted(ticketMemoryResource(ticketId));
    }
    default:
      return null;
  }
}
