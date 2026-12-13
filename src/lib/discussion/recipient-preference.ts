import type { MentionDirectory } from "@/components/shell/types";
import { parseMentions, type ParsedMention } from "@/lib/projects/mentions";

type RecipientStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;
export type RecipientPreference = { kind: "agent" | "user"; ref: string };

/** Reuse a choice across a project's docks, never across users or projects. */
export function discussionRecipientKey(
  workspaceSlug: string | null | undefined,
  projectId: string,
  userId: string | null | undefined,
): string | null {
  return workspaceSlug && projectId && userId
    ? `agent-os:discussion-recipient:${JSON.stringify([workspaceSlug, projectId, userId])}`
    : null;
}

/** A group's composer remembers its recipient the same way, per member and group. */
export function groupRecipientKey(
  workspaceSlug: string | null | undefined,
  channelId: string,
  userId: string | null | undefined,
): string | null {
  return workspaceSlug && channelId && userId
    ? `agent-os:group-recipient:${JSON.stringify([workspaceSlug, channelId, userId])}`
    : null;
}

/** A task's conversation uses the group composer, so it remembers per member and task. */
export function ticketRecipientKey(
  workspaceSlug: string | null | undefined,
  ticketId: string,
  userId: string | null | undefined,
): string | null {
  return workspaceSlug && ticketId && userId
    ? `agent-os:ticket-recipient:${JSON.stringify([workspaceSlug, ticketId, userId])}`
    : null;
}

function storedRow(store: RecipientStore, key: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(store.getItem(key) ?? "null");
    return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function preferenceFrom(value: unknown): RecipientPreference | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  return (row.kind === "agent" || row.kind === "user") &&
    typeof row.ref === "string" && row.ref.trim().length > 0
    ? { kind: row.kind, ref: row.ref } : null;
}

export function recipientKey(recipient: { kind: string; ref: string }): string {
  return `${recipient.kind}:${recipient.ref}`;
}

/** Agents and people only, each once, in the order given. */
export function uniqueRecipients(
  recipients: readonly { kind: string; ref: string }[],
): RecipientPreference[] {
  const seen = new Set<string>();
  return recipients.flatMap((recipient) => {
    const preference = preferenceFrom(recipient);
    if (!preference || seen.has(recipientKey(preference))) return [];
    seen.add(recipientKey(preference));
    return [preference];
  });
}

/**
 * Every saved recipient. One is saved as `v: 1`, the only row a task writes;
 * a Project's chat or a group may save several (`v: 2`).
 */
export function readRecipientPreferences(store: RecipientStore, key: string): RecipientPreference[] {
  const row = storedRow(store, key);
  if (row?.v === 1) {
    const one = preferenceFrom(row);
    return one ? [one] : [];
  }
  if (row?.v === 2 && Array.isArray(row.recipients)) return uniqueRecipients(row.recipients);
  return [];
}

/**
 * Whether this person has ever chosen here — including choosing nobody. A
 * surface that seeds a default (the personal group's Agent Manager) applies it
 * only until then, so clearing the seed sticks across visits.
 */
export function hasRecipientPreference(store: RecipientStore, key: string): boolean {
  const row = storedRow(store, key);
  if (row?.v === 2) return Array.isArray(row.recipients);
  return !!row && row.v === 1 && (row.kind === "none" || preferenceFrom(row) !== null);
}

export function writeRecipientPreferences(
  store: RecipientStore,
  key: string,
  recipients: readonly { kind: string; ref: string }[],
): void {
  // Keep identity only; names and permissions come from the live directory.
  const kept = uniqueRecipients(recipients);
  // An explicit "nobody" is a choice too; see `hasRecipientPreference`. One
  // recipient keeps the `v: 1` row, which is all a task reads.
  const row = kept.length === 0 ? { v: 1, kind: "none" }
    : kept.length === 1 ? { v: 1, ...kept[0] }
    : { v: 2, recipients: kept };
  try {
    store.setItem(key, JSON.stringify(row));
  } catch { /* Browser storage is optional. */ }
}

/** A stale or revoked recipient must never silently address the next message. */
export function resolveDiscussionRecipient(
  preference: RecipientPreference | null,
  directory: MentionDirectory,
): ParsedMention | null {
  if (preference?.kind === "agent") {
    const agent = directory.agents.find((entry) => entry.slug === preference.ref);
    return agent ? { kind: "agent", ref: agent.slug, label: agent.name || agent.slug } : null;
  }
  if (preference?.kind === "user") {
    const person = directory.people.find((entry) => entry.userId === preference.ref);
    return person ? { kind: "user", ref: person.userId, label: person.name ?? person.email ?? person.userId } : null;
  }
  return null;
}

export function resolveDiscussionRecipients(
  preferences: readonly RecipientPreference[],
  directory: MentionDirectory,
): ParsedMention[] {
  return preferences.flatMap((preference) => {
    const recipient = resolveDiscussionRecipient(preference, directory);
    return recipient ? [recipient] : [];
  });
}

/** The agents and people a draft `@`-mentions, each once. */
export function draftRecipients(body: string): RecipientPreference[] {
  return uniqueRecipients(parseMentions(body));
}

/**
 * Keep a Project chat's recipients and its draft's mentions one choice: a
 * mention typed into the draft selects its agent or person, and one deleted
 * from it clears them. Whatever the draft didn't change stays as chosen.
 */
export function syncRecipientsWithDraft(
  recipients: readonly RecipientPreference[],
  before: readonly RecipientPreference[],
  after: readonly RecipientPreference[],
): RecipientPreference[] {
  const had = new Set(before.map(recipientKey));
  const has = new Set(after.map(recipientKey));
  return uniqueRecipients([
    ...recipients.filter((recipient) => !had.has(recipientKey(recipient)) || has.has(recipientKey(recipient))),
    ...after.filter((recipient) => !had.has(recipientKey(recipient))),
  ]);
}
