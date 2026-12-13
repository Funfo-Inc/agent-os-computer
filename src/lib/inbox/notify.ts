import "server-only";

import { randomUUID } from "node:crypto";

import { after } from "next/server";

import { serverEnv } from "@/env";
import { sendTransactionalEmail } from "@/lib/email/resend";
import { normalizeLocale, type Locale } from "@/lib/i18n/locales";
import {
  inboxEmailActorUserId,
  inboxEmailContent,
  inboxEmailNameRefs,
  renderInboxNotificationEmail,
  workspaceNotificationsUrl,
} from "@/lib/inbox/email-content";
import type { supabaseAdmin } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/types";
import { NOTIFICATION_EMAILS_PER_DAY, ceilingWindowStart } from "@/lib/platform-ceilings";

type SupabaseAdmin = ReturnType<typeof supabaseAdmin>;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type InboxNotificationInsert = {
  /** Assigned here when absent, so the email can link to its own row. */
  id?: string;
  tenant_id: string;
  user_id: string;
  kind: string;
  payload: Json;
  /**
   * The whole message a discussion notification is about, for its email only:
   * the payload keeps the clipped `preview` the inbox row shows, so the full
   * text is never stored once per recipient.
   */
  emailMessage?: string | null;
};

/**
 * Kinds that reach the inbox only, with no email.
 *
 * A Project's chat is a conversation: a person who asks an agent there gets a
 * reply a minute later, and one mail per reply and per mention buried the
 * mailbox in copies of what the inbox already shows. Group messages and
 * Project task comments still email.
 *
 * An agent's question (`ask_user`) is the same: most are asked in a chat the
 * person is in, and each one mailed them what the question card on screen
 * already says. The cost is a question asked while they are away (a task
 * running by itself): it waits in the inbox until they open the app.
 */
const INBOX_ONLY_KINDS: ReadonlySet<string> = new Set([
  "project_comment_created",
  "agent_question",
]);

/** Whether a notification of this kind is also sent to the recipient's mailbox. */
export function inboxNotificationSendsEmail(kind: string): boolean {
  return !INBOX_ONLY_KINDS.has(kind);
}

/**
 * The one way to create inbox notifications: insert the rows, then email each
 * recipient through Resend. Every insert site routes through here so a new
 * notification kind gets its mailbox delivery for free; `INBOX_ONLY_KINDS`
 * lists the kinds that opt out.
 *
 * The insert is awaited and its error returned — callers keep their existing
 * "swallow vs. 500" policies. The email fan-out is scheduled for after the
 * response and is best-effort: a Resend outage or an unset RESEND_API_KEY /
 * RESEND_FROM_EMAIL must never fail the action that produced the
 * notification.
 */
export async function createInboxNotifications(
  admin: SupabaseAdmin,
  rows: InboxNotificationInsert | InboxNotificationInsert[],
): Promise<{ error: { message: string } | null }> {
  const list = (Array.isArray(rows) ? rows : [rows]).map((row) => ({
    ...row,
    id: row.id ?? randomUUID(),
  }));
  if (list.length === 0) return { error: null };

  // Everything but the email-only message goes in, so a column added to the
  // insert type later isn't silently left out.
  const { error } = await admin
    .from("inbox_notifications")
    .insert(list.map(({ emailMessage: _emailMessage, ...row }) => row));
  if (error) return { error: { message: error.message } };

  scheduleNotificationEmails(
    admin,
    list.filter((row) => inboxNotificationSendsEmail(row.kind)),
  );
  return { error: null };
}

/**
 * Mark the inbox notifications that point at comments being deleted.
 *
 * Not delete them. The email for a notification goes out the moment it is
 * created and cannot be recalled, so clearing the row leaves the recipient
 * holding a mail about a message their inbox has no record of — the "I got the
 * email but there is no entry" complaint. The row therefore stays and carries
 * `subject_deleted_at`, which the inbox reads to drop the preview, say the
 * message was deleted, and link to the channel instead of to a message that no
 * longer exists.
 *
 * Best-effort by design: a message the user asked to remove is removed even if
 * this fails, and the caller's delete has already succeeded by now.
 */
export async function markCommentNotificationsSubjectDeleted(
  admin: SupabaseAdmin,
  params: { tenantId: string; commentIds: readonly string[] },
): Promise<void> {
  await markNotificationsByPayloadId(admin, {
    tenantId: params.tenantId,
    payloadKey: "commentId",
    ids: params.commentIds,
  });
}

/** Same contract for feed messages, whose payloads carry `messageId`. */
export async function markFeedMessageNotificationsSubjectDeleted(
  admin: SupabaseAdmin,
  params: { tenantId: string; messageIds: readonly string[] },
): Promise<void> {
  await markNotificationsByPayloadId(admin, {
    tenantId: params.tenantId,
    payloadKey: "messageId",
    ids: params.messageIds,
  });
}

/**
 * Same contract for a whole feed group: deleting one destroys every message in
 * it, so every notification those messages produced loses its subject at once.
 * Matched on the payload's `channelId` rather than a message-id list — the
 * messages are already gone by the time this runs.
 *
 * The same reasoning as above applies with more force: those emails went out,
 * and there is no group left to send the reader to. The rows stay, stamped, so
 * the inbox can say the message is gone instead of the mail describing
 * something the app has no record of.
 */
export async function markFeedGroupNotificationsSubjectDeleted(
  admin: SupabaseAdmin,
  params: { tenantId: string; channelId: string },
): Promise<void> {
  await markNotificationsByPayloadId(admin, {
    tenantId: params.tenantId,
    payloadKey: "channelId",
    ids: [params.channelId],
  });
}

async function markNotificationsByPayloadId(
  admin: SupabaseAdmin,
  params: {
    tenantId: string;
    payloadKey: "commentId" | "messageId" | "channelId";
    ids: readonly string[];
  },
): Promise<void> {
  // The ids are interpolated into a PostgREST value list, so accept only
  // UUID-shaped strings — a stray comma or quote would rewrite the filter.
  const ids = Array.from(new Set(params.ids.filter((id) => UUID_RE.test(id))));
  if (ids.length === 0) return;
  try {
    const { error } = await admin
      .from("inbox_notifications")
      .update({ subject_deleted_at: new Date().toISOString() })
      .eq("tenant_id", params.tenantId)
      // A message deleted twice (a cascade racing a retry) keeps the first
      // stamp — the moment it went, not the moment we noticed again.
      .is("subject_deleted_at", null)
      .filter(`payload->>${params.payloadKey}`, "in", `(${ids.join(",")})`);
    if (error) throw new Error(error.message);
  } catch (err) {
    console.error(
      `[inbox] failed to mark notifications by ${params.payloadKey} for deleted content`,
      err,
    );
  }
}

/**
 * Drop the rows of an agent computer that has passed its daily ceiling for
 * notification emails (platform-ceilings.ts). The inbox rows are already
 * written; only the mail is skipped. Several routes an agent computer calls
 * create notifications with keys it chooses, so without a ceiling it could
 * mail its members without end from the platform's address. A failed count
 * lets the mail through: this is a brake, not a gate.
 */
async function withinEmailCeiling<Row extends InboxNotificationInsert>(
  admin: SupabaseAdmin,
  rows: Row[],
): Promise<Row[]> {
  const tenantIds = Array.from(new Set(rows.map((row) => row.tenant_id)));
  const over = new Set<string>();
  await Promise.all(
    tenantIds.map(async (tenantId) => {
      let count: number | null = null;
      try {
        const counted = await admin
          .from("inbox_notifications")
          .select("id", { count: "exact", head: true })
          .eq("tenant_id", tenantId)
          .gt("created_at", ceilingWindowStart())
          .not("kind", "in", `(${Array.from(INBOX_ONLY_KINDS).join(",")})`);
        if (!counted.error) count = counted.count;
      } catch {
        // Counting failed: the mail goes out.
      }
      if (count === null) return;
      // The rows being sent are already in the count, so "over" means the
      // ceiling was passed before or by this batch.
      if (count > NOTIFICATION_EMAILS_PER_DAY) {
        over.add(tenantId);
        console.warn(`[inbox] tenant=${tenantId} is over its notification email ceiling (${count} in 24h); mail skipped`);
      }
    }),
  );
  return over.size === 0 ? rows : rows.filter((row) => !over.has(row.tenant_id));
}

function scheduleNotificationEmails(
  admin: SupabaseAdmin,
  rows: (InboxNotificationInsert & { id: string })[],
): void {
  if (rows.length === 0) return;
  const env = serverEnv();
  if (!env.resendApiKey || !env.resendFromEmail) return;

  const deliver = () =>
    withinEmailCeiling(admin, rows)
      .then((allowed) => deliverNotificationEmails(admin, allowed))
      .catch((err) => {
        console.error("[inbox] notification email fan-out failed", err);
      });
  try {
    after(deliver);
  } catch {
    // No request scope to defer into — deliver without blocking the caller.
    void deliver();
  }
}

/**
 * Resolve each tenant id to its slug, for the workspace-scoped link each email
 * opens, and the agent computer's name, which the email's footer names.
 *
 * Best-effort: a failed lookup falls back to the slugless path rather than
 * dropping the CTA — see `workspaceNotificationsUrl` — and to no footer.
 */
async function workspacesByTenant(
  admin: SupabaseAdmin,
  tenantIds: readonly string[],
): Promise<Map<string, { slug: string | null; name: string | null }>> {
  const ids = Array.from(new Set(tenantIds));
  const tenants = new Map<string, { slug: string | null; name: string | null }>();
  if (ids.length > 0) {
    try {
      const { data, error } = await admin.from("tenants").select("id, slug, name").in("id", ids);
      if (error) throw new Error(error.message);
      for (const row of data ?? []) {
        tenants.set(row.id, { slug: row.slug || null, name: row.name?.trim() || null });
      }
    } catch (err) {
      console.error("[inbox] failed to resolve agent computers for notification emails", err);
    }
  }
  return new Map(
    ids.map((id) => [id, { slug: tenants.get(id)?.slug ?? null, name: tenants.get(id)?.name ?? null }]),
  );
}

/** Agent id → display name, for the discussion emails an agent wrote. Best-effort. */
async function agentNames(
  admin: SupabaseAdmin,
  agentIds: ReadonlySet<string>,
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const ids = Array.from(agentIds).filter((id) => UUID_RE.test(id));
  if (ids.length === 0) return out;
  try {
    const { data, error } = await admin.from("agents").select("id, name").in("id", ids);
    if (error) throw new Error(error.message);
    for (const row of data ?? []) {
      if (row.name?.trim()) out.set(row.id, row.name.trim());
    }
  } catch (err) {
    console.error("[inbox] failed to resolve agent names for notification emails", err);
  }
  return out;
}

async function deliverNotificationEmails(
  admin: SupabaseAdmin,
  rows: (InboxNotificationInsert & { id: string })[],
): Promise<void> {
  const env = serverEnv();

  const userIds = new Set<string>();
  const agentIds = new Set<string>();
  for (const row of rows) {
    userIds.add(row.user_id);
    const refs = inboxEmailNameRefs(row.kind, row.payload);
    for (const id of refs.userIds) userIds.add(id);
    for (const id of refs.agentIds) agentIds.add(id);
  }

  const users = new Map<
    string,
    { email: string | null; name: string | null; locale: Locale }
  >();
  await Promise.all(
    Array.from(userIds, async (userId) => {
      try {
        const { data } = await admin.auth.admin.getUserById(userId);
        const user = data?.user;
        const meta = (user?.user_metadata ?? {}) as Record<string, unknown>;
        users.set(userId, {
          email: user?.email ?? null,
          name:
            (typeof meta.username === "string" ? meta.username : null) ??
            (typeof meta.full_name === "string" ? meta.full_name : null) ??
            (typeof meta.name === "string" ? meta.name : null) ??
            user?.email?.split("@")[0] ??
            null,
          locale: normalizeLocale(meta.locale),
        });
      } catch {
        users.set(userId, { email: null, name: null, locale: normalizeLocale(null) });
      }
    }),
  );

  const [workspaces, agents] = await Promise.all([
    workspacesByTenant(
      admin,
      rows.map((row) => row.tenant_id),
    ),
    agentNames(admin, agentIds),
  ]);
  const userNames = new Map<string, string>();
  for (const [id, user] of users) {
    if (user.name) userNames.set(id, user.name);
  }

  await Promise.all(
    rows.map(async (row) => {
      const recipient = users.get(row.user_id);
      if (!recipient?.email) return;
      const workspace = workspaces.get(row.tenant_id);

      const actorId = inboxEmailActorUserId(row.kind, row.payload);
      const copy = inboxEmailContent(
        row.kind,
        row.payload,
        actorId ? (users.get(actorId)?.name ?? null) : null,
        recipient.locale,
        { users: userNames, agents, recipientUserId: row.user_id },
        row.emailMessage,
      );
      const { html, text } = renderInboxNotificationEmail({
        ...copy,
        notificationsUrl: workspaceNotificationsUrl(env.appUrl, workspace?.slug ?? null, row.id),
        workspaceName: workspace?.name ?? null,
        locale: recipient.locale,
        appUrl: env.appUrl,
      });
      try {
        await sendTransactionalEmail({
          to: recipient.email,
          subject: copy.subject,
          html,
          text,
        });
      } catch (err) {
        console.error(`[inbox] notification email failed (kind=${row.kind})`, err);
      }
    }),
  );
}
