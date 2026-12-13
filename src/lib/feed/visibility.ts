/**
 * The group audience rule, on its own so every reader shares one copy.
 *
 * A public group's audience is the whole workspace; a members group's audience
 * is its `feed_channel_members` set. That single distinction decides who may
 * read a group's posts (`resolveFeedChannelView`) AND who may read the
 * transcript of an agent run a mention in that group started
 * (`resolveSurfaceSessionAccess`) — two call sites, in different layers, that
 * must never disagree.
 *
 * It lives here rather than in `feed/access.ts` because that module is server
 * route machinery (`NextResponse`, the admin client). A leaf with no imports
 * can be shared by anything, which is what stops the second reader from
 * carrying its own hand-rolled copy of the rule.
 *
 * Deliberately keyed on `=== "members"`, not `!== "public"`: a visibility value
 * added later defaults to the RESTRICTIVE reading everywhere at once — the
 * group is not treated as world-readable until someone decides it is.
 */
export function isMembersChannel(channel: { visibility: string | null }): boolean {
  return channel.visibility === "members";
}
