import "server-only";

import type { RuntimeAgentVersion } from "@/components/shell/types";
import { agentEditChanges, editedVersionPair } from "@/lib/agents/edit-notification-changes";
import { createInboxNotifications } from "@/lib/inbox/notify";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/types";

/**
 * Inbox notifications for the agent-sharing surfaces, and for the two things
 * someone else can do TO an agent you own. Who hears about what:
 *
 * | Event                                    | Recipients                     |
 * |------------------------------------------|--------------------------------|
 * | Agent made public (share with workspace) | whole workspace, minus actor   |
 * | Blueprint sharing turned on (introduce)  | whole workspace, minus actor   |
 * | Member granted access to a private agent | the newly granted members only |
 * | Agent cloned                             | the origin agent's owner only  |
 * | Config edited by a non-owner             | the owner only                 |
 * | Ownership reassigned                     | new + previous owner           |
 * | Deleted by a non-owner                   | the owner only                 |
 *
 * Owners should hear about collaborator edits and completed hand-offs.
 * Ownership transfer itself is restricted to the current owner; notifications
 * do not grant an admin the right to take ownership. (Editing an agent is close to
 * acting as it: its OAuth credentials are its own, and its scheduled runs fire
 * unattended.)
 *
 * Revocations (unshare, stop cloning, grant removal) are deliberately silent —
 * access simply disappears; a notification would only advertise the removal.
 *
 * Every helper swallows its own errors (log + continue): a failed notification
 * insert must never fail the sharing action that triggered it. Stale rows are
 * filtered at read time by /api/inbox/notifications (agent deleted, sharing
 * revoked, grant removed), mirroring how chat/drive share notifications work.
 */

type SupabaseAdmin = ReturnType<typeof supabaseAdmin>;

/** Identity snapshot stored in the payload (also re-hydrated at read time). */
export type AgentShareTarget = {
  id: string;
  slug: string;
  name: string;
};

async function workspaceMemberIds(
  admin: SupabaseAdmin,
  tenantId: string,
): Promise<string[]> {
  const { data, error } = await admin
    .from("tenant_members")
    .select("user_id")
    .eq("tenant_id", tenantId);
  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => row.user_id);
}

async function insertAgentNotifications({
  admin,
  tenantId,
  kind,
  payload,
  recipients,
}: {
  admin: SupabaseAdmin;
  tenantId: string;
  kind:
    | "agent_shared_workspace"
    | "agent_introduced"
    | "agent_member_granted"
    | "agent_cloned"
    | "agent_config_edited"
    | "agent_owner_changed"
    | "agent_deleted";
  payload: Json;
  recipients: string[];
}): Promise<void> {
  const unique = Array.from(new Set(recipients)).filter(Boolean);
  if (unique.length === 0) return;
  const { error } = await createInboxNotifications(
    admin,
    unique.map((userId) => ({
      tenant_id: tenantId,
      user_id: userId,
      kind,
      payload,
    })),
  );
  if (error) throw new Error(error.message);
}

function sharePayload(agent: AgentShareTarget, actorUserId: string | null): Json {
  return {
    agentId: agent.id,
    agentSlug: agent.slug,
    agentName: agent.name,
    sharedBy: actorUserId,
  } satisfies Json;
}

/** An agent went private → public: tell everyone except whoever flipped it. */
export async function notifyAgentSharedWithWorkspace({
  admin,
  tenantId,
  agent,
  actorUserId,
}: {
  admin: SupabaseAdmin;
  tenantId: string;
  agent: AgentShareTarget;
  actorUserId: string;
}): Promise<void> {
  try {
    const memberIds = await workspaceMemberIds(admin, tenantId);
    await insertAgentNotifications({
      admin,
      tenantId,
      kind: "agent_shared_workspace",
      payload: sharePayload(agent, actorUserId),
      recipients: memberIds.filter((id) => id !== actorUserId),
    });
  } catch (err) {
    console.error("[share-notifications] agent_shared_workspace failed", err);
  }
}

/**
 * Blueprint sharing turned ON for a private agent: every member may now clone
 * it (the introduce link and the inbox "introduced" card are both open to the
 * whole workspace), so everyone except the owner hears about it.
 */
export async function notifyAgentIntroduced({
  admin,
  tenantId,
  agent,
  actorUserId,
}: {
  admin: SupabaseAdmin;
  tenantId: string;
  agent: AgentShareTarget;
  actorUserId: string;
}): Promise<void> {
  try {
    const memberIds = await workspaceMemberIds(admin, tenantId);
    await insertAgentNotifications({
      admin,
      tenantId,
      kind: "agent_introduced",
      payload: sharePayload(agent, actorUserId),
      recipients: memberIds.filter((id) => id !== actorUserId),
    });
  } catch (err) {
    console.error("[share-notifications] agent_introduced failed", err);
  }
}

/** Members newly added to a private agent's grant list: tell just them. */
export async function notifyAgentMembersGranted({
  admin,
  tenantId,
  agent,
  actorUserId,
  userIds,
}: {
  admin: SupabaseAdmin;
  tenantId: string;
  agent: AgentShareTarget;
  actorUserId: string;
  userIds: string[];
}): Promise<void> {
  try {
    await insertAgentNotifications({
      admin,
      tenantId,
      kind: "agent_member_granted",
      payload: sharePayload(agent, actorUserId),
      recipients: userIds.filter((id) => id !== actorUserId),
    });
  } catch (err) {
    console.error("[share-notifications] agent_member_granted failed", err);
  }
}

/**
 * How long one editor's changes to an agent collapse into a single
 * notification. Saving is iterative — an admin fixing a teammate's agent may
 * hit save a dozen times in a row — and each notification is also an email, so
 * the owner should get "wei changed your agent" once per working session, not
 * once per keystroke-batch. Later saves in the window update that row's change
 * list rather than vanish.
 */
const CONFIG_EDIT_DEDUPE_MS = 60 * 60 * 1000;

/**
 * Somebody who is not the owner saved a change to an agent's config. Tells the
 * owner, and nobody else: this is accountability for the owner, not workspace
 * news.
 *
 * Says what changed when it can: given the agent's version history, the row
 * carries the diff between the save and the version before it ("Model: GPT-5.6
 * Terra → GPT-6.1 Sol") — see `edit-notification-changes.ts`. Without it (the
 * agent computer was unreachable, or the save cut no version) the row still
 * names the editor and the agent, and the version history holds the rest.
 *
 * No-ops when the agent has no owner (seeded/managed rows) and when the editor
 * IS the owner (the overwhelmingly common case — this is called on every
 * edit). A second save by the same editor inside the dedupe window sends no
 * second email; it widens the existing row's change list instead, so the row
 * the owner opens describes everything that editor changed in the sitting.
 */
export async function notifyAgentConfigEdited({
  admin,
  tenantId,
  agent,
  ownerUserId,
  actorUserId,
  versions = null,
}: {
  admin: SupabaseAdmin;
  tenantId: string;
  agent: AgentShareTarget;
  ownerUserId: string | null;
  actorUserId: string;
  /** The agent's version history, read after the save. */
  versions?: readonly RuntimeAgentVersion[] | null;
}): Promise<void> {
  if (!ownerUserId || ownerUserId === actorUserId) return;
  try {
    const since = new Date(Date.now() - CONFIG_EDIT_DEDUPE_MS).toISOString();
    const { data: recent } = await admin
      .from("inbox_notifications")
      .select("id, payload")
      .eq("tenant_id", tenantId)
      .eq("user_id", ownerUserId)
      .eq("kind", "agent_config_edited")
      .eq("payload->>agentId", agent.id)
      .eq("payload->>editedBy", actorUserId)
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .limit(1);
    const existing = recent?.[0] ?? null;

    if (existing) {
      const payload = jsonObject(existing.payload);
      const base = typeof payload.fromVersion === "number" ? payload.fromVersion : null;
      // A row without a starting version can't be widened honestly: its
      // first save was never described, so leave it pointing at the history.
      if (!versions || base === null) return;
      const pair = editedVersionPair(versions, { actorUserId, baseVersionNumber: base });
      if (!pair) return;
      await admin
        .from("inbox_notifications")
        .update({
          payload: {
            ...payload,
            toVersion: pair.current.versionNumber,
            changes: await describedChanges(admin, tenantId, pair),
          } satisfies Json,
        })
        .eq("id", existing.id);
      return;
    }

    const pair = versions ? editedVersionPair(versions, { actorUserId }) : null;
    await insertAgentNotifications({
      admin,
      tenantId,
      kind: "agent_config_edited",
      payload: {
        agentId: agent.id,
        agentSlug: agent.slug,
        agentName: agent.name,
        editedBy: actorUserId,
        ...(pair
          ? {
              fromVersion: pair.previous.versionNumber,
              toVersion: pair.current.versionNumber,
              changes: await describedChanges(admin, tenantId, pair),
            }
          : {}),
      } satisfies Json,
      recipients: [ownerUserId],
    });
  } catch (err) {
    console.error("[share-notifications] agent_config_edited failed", err);
  }
}

function jsonObject(value: Json | null | undefined): { [key: string]: Json | undefined } {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

/**
 * The stored change list, with subagents named the way the owner knows them —
 * a slug like `daily-sales-1a2b3c4d` means nothing in an email.
 */
async function describedChanges(
  admin: SupabaseAdmin,
  tenantId: string,
  pair: { current: RuntimeAgentVersion; previous: RuntimeAgentVersion },
): Promise<Json> {
  const changes = agentEditChanges(pair.current, pair.previous);
  const subagents = changes.find((change) => change.field === "subagent_slugs");
  if (subagents) {
    const slugs = [...(subagents.added ?? []), ...(subagents.removed ?? [])];
    const { data } = await admin
      .from("agents")
      .select("slug, name")
      .eq("tenant_id", tenantId)
      .in("slug", slugs);
    const names = new Map(
      ((data ?? []) as { slug: string; name: string | null }[]).map((row) => [
        row.slug,
        row.name?.trim() || row.slug,
      ]),
    );
    const named = (list: string[] | undefined) => list?.map((slug) => names.get(slug) ?? slug);
    subagents.added = named(subagents.added);
    subagents.removed = named(subagents.removed);
  }
  return changes as Json;
}

/**
 * An agent was reassigned. Both ends hear it — the new owner because they now
 * hold it, the previous owner because an admin-driven hand-off is otherwise
 * indistinguishable from the agent vanishing from their fleet. The actor hears
 * nothing about their own action.
 */
export async function notifyAgentOwnerChanged({
  admin,
  tenantId,
  agent,
  actorUserId,
  newOwnerUserId,
  previousOwnerUserId,
}: {
  admin: SupabaseAdmin;
  tenantId: string;
  agent: AgentShareTarget;
  actorUserId: string;
  newOwnerUserId: string;
  previousOwnerUserId: string | null;
}): Promise<void> {
  try {
    await insertAgentNotifications({
      admin,
      tenantId,
      kind: "agent_owner_changed",
      payload: {
        agentId: agent.id,
        agentSlug: agent.slug,
        agentName: agent.name,
        changedBy: actorUserId,
        newOwnerUserId,
        previousOwnerUserId,
      } satisfies Json,
      recipients: [newOwnerUserId, previousOwnerUserId ?? ""].filter(
        (id) => id && id !== actorUserId,
      ),
    });
  } catch (err) {
    console.error("[share-notifications] agent_owner_changed failed", err);
  }
}

/**
 * An agent computer owner/admin deleted an agent someone else owns. The owner
 * hears it, because otherwise the agent just vanishes from their fleet. The
 * payload is a snapshot of the agent's name and slug: the row is gone, so the
 * inbox cannot look them up.
 */
export async function notifyAgentDeleted({
  admin,
  tenantId,
  agent,
  ownerUserId,
  actorUserId,
}: {
  admin: SupabaseAdmin;
  tenantId: string;
  agent: AgentShareTarget;
  ownerUserId: string | null;
  actorUserId: string;
}): Promise<void> {
  if (!ownerUserId || ownerUserId === actorUserId) return;
  try {
    await insertAgentNotifications({
      admin,
      tenantId,
      kind: "agent_deleted",
      payload: {
        agentId: agent.id,
        agentSlug: agent.slug,
        agentName: agent.name,
        deletedBy: actorUserId,
      } satisfies Json,
      recipients: [ownerUserId],
    });
  } catch (err) {
    console.error("[share-notifications] agent_deleted failed", err);
  }
}

/** Someone took a clone: tell the origin agent's owner (never the cloner). */
export async function notifyAgentCloned({
  admin,
  tenantId,
  agent,
  ownerUserId,
  clonedBy,
}: {
  admin: SupabaseAdmin;
  tenantId: string;
  agent: AgentShareTarget;
  ownerUserId: string | null;
  clonedBy: string;
}): Promise<void> {
  if (!ownerUserId || ownerUserId === clonedBy) return;
  try {
    await insertAgentNotifications({
      admin,
      tenantId,
      kind: "agent_cloned",
      payload: {
        agentId: agent.id,
        agentSlug: agent.slug,
        agentName: agent.name,
        clonedBy,
      } satisfies Json,
      recipients: [ownerUserId],
    });
  } catch (err) {
    console.error("[share-notifications] agent_cloned failed", err);
  }
}
