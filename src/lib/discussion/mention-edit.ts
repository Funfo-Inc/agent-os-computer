import { mentionedUserIds, mentionsEveryone } from "@/lib/projects/mentions";

/**
 * What an edit newly addresses.
 *
 * Mentions were a send-time-only event: the POST fanned out notifications and
 * the PATCH did not, so the ordinary way people actually write — post, notice
 * you forgot to loop someone in, edit them in — reached nobody at all, with
 * the edited message sitting in the channel looking exactly like a delivered
 * one. Every discussion surface (feed channel, project topic, ticket channel)
 * had the same hole, so the diff lives here and each PATCH route notifies with
 * its own surface's fan-out.
 *
 * The diff is against the body being replaced, so an edit notifies only the
 * people it *adds*. Re-notifying everyone already on the message would turn a
 * typo fix into a second ping, which is how a channel teaches people to
 * ignore it.
 *
 * Pure module: no Supabase, no request — the routes bring the bodies.
 */

/**
 * The `@`-mentioned users in `nextBody` that `previousBody` did not name.
 *
 * The author is dropped: editing your own message to mention yourself is not
 * an event. Ids are returned in the order they appear, de-duplicated by
 * `mentionedUserIds`; the caller still owes the membership/audience filter
 * that decides whether a named id may be reached at all.
 */
export function newlyMentionedUserIds(input: {
  previousBody: string;
  nextBody: string;
  authorUserId?: string | null;
}): string[] {
  const before = new Set(mentionedUserIds(input.previousBody));
  return mentionedUserIds(input.nextBody).filter(
    (userId) => !before.has(userId) && userId !== input.authorUserId,
  );
}

/**
 * Whether the edit is what introduced `@everyone`.
 *
 * A broadcast already carried by the original body has been delivered; only a
 * newly added one is an announcement nobody has heard. The caller still
 * decides whether this author may broadcast here at all.
 */
export function broadcastNewlyAdded(input: {
  previousBody: string;
  nextBody: string;
}): boolean {
  return mentionsEveryone(input.nextBody) && !mentionsEveryone(input.previousBody);
}
