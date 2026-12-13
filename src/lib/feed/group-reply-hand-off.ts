import { MAX_LISTED_PEERS, type MentionPeer } from "@/lib/discussion/mention-chain";
import type { Locale } from "@/lib/i18n/locales";
import { translate } from "@/lib/i18n/translate";
import { mentionedAgentSlugs, normalizeAgentMentions } from "@/lib/projects/mentions";

/**
 * `@agent` inside an agent's own reply in a group: the agent hands part of
 * the conversation to another agent of the group, which answers there, as
 * itself. One hand-off per request, the same reach an agent's `group_post`
 * from a chat or a task already had (it wakes the agents it mentions, and
 * the agents it wakes wake nobody).
 *
 * Until 2026-11-26 a group reply woke nobody at all. So asking an agent in a
 * chat to post and mention a colleague worked, and asking it the same thing
 * in the group did not: it wrote the mention, the colleague never answered,
 * and nothing said why (seen on the Mac app, 2026-11-25).
 *
 * The rule has no depth column to read (`feed_message_turns` opens every
 * group turn at depth 0), so it is read off the messages a turn answers: a
 * turn may hand off only when a person wrote every one of them. A turn an
 * agent's message started, by a hand-off or a `group_post`, is the end of the
 * line. That is the same test the turn's `mention_author` uses, so what the
 * agent is told and what its reply does agree.
 *
 * Pure module: the gates that need the database (the agents' and the asking
 * person's place in the group, the per-message cap) are applied by the caller
 * (`turns/reply-effects.ts`), as the `group_post` route applies them.
 */

/** The two columns that say who wrote a group message. */
export type GroupMessageAuthor = { author_id: string | null; agent_id: string | null };

/** Whether a reply to `inputs` may wake another agent: only when a person wrote each of them. */
export function groupReplyMayHandOff(inputs: ReadonlyArray<GroupMessageAuthor>): boolean {
  return inputs.length > 0 && inputs.every((message) => Boolean(message.author_id) && !message.agent_id);
}

/**
 * The agents of `peers` a reply names, in the order it names them: a typed
 * `@slug` or `@Name`, or a token the agent wrote itself. `peers` is the
 * group's other agents, so a name from outside the group names nobody.
 */
export function groupReplyCandidates<Agent extends MentionPeer>(
  body: string,
  authorSlug: string,
  peers: ReadonlyArray<Agent>,
): Agent[] {
  // An agent cannot wake itself.
  const others = peers.filter((agent) => agent.slug !== authorSlug);
  if (others.length === 0) return [];
  return mentionedAgentSlugs(normalizeAgentMentions(body, others))
    .map((slug) => others.find((agent) => agent.slug === slug))
    .filter((agent): agent is Agent => Boolean(agent));
}

/**
 * The reply as it is stored once `wake` is known: the mentions that start a
 * run become tokens, so they are drawn as mentions. A name that wakes nobody
 * stays plain text, because a mention on the page promises an answer.
 */
export function groupReplyBody(body: string, wake: ReadonlyArray<MentionPeer>): string {
  return wake.length > 0 ? normalizeAgentMentions(body, wake) : body;
}

/**
 * What a mentioned agent is told about bringing another agent in.
 *
 * `peers` is null when this reply cannot hand off at all (an agent's message
 * started the turn, nobody asked for it, or the old engine answers), and
 * otherwise the group's other agents: the asking person is in the group, so
 * they may wake each of them there.
 */
export function groupHandOffLines(locale: Locale, peers: ReadonlyArray<MentionPeer> | null): string[] {
  if (peers === null) {
    return [
      translate(
        locale,
        "An agent you mention in your reply is not woken and will not answer. If another agent is needed, say which one, so a person can mention it.",
      ),
    ];
  }
  const listed = peers.slice(0, MAX_LISTED_PEERS);
  if (listed.length === 0) {
    return [
      translate(
        locale,
        "No other agent is in this group, so an agent you mention in your reply is not woken. If another agent is needed, say which one, so a person can add it to the group and mention it.",
      ),
    ];
  }
  const agents = listed
    .map((peer) =>
      peer.name.trim() && peer.name.trim() !== peer.slug ? `@${peer.slug} (${peer.name.trim()})` : `@${peer.slug}`,
    )
    .join(", ");
  return [
    translate(locale, "Other agents in this group: {agents}.", { agents }),
    translate(
      locale,
      "To bring one of them into this conversation, write its @slug in your reply as plain text. It reads your reply and answers here, in this group. Mention an agent only when you need something from it: every mention starts a run of that agent. An agent outside this group is not woken by a mention, and neither is an agent mentioned by the one you bring in.",
    ),
  ];
}
