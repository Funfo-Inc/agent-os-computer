import { translate } from "@/lib/i18n/translate";
import type { Locale } from "@/lib/i18n/locales";

/**
 * How far an `@` can travel between agents inside one discussion.
 *
 * A person mentions an agent; that agent's reply may itself mention another
 * agent, which then answers in the same discussion — the hand-off a human
 * would otherwise have to type. Every hop is a full agent run, and two agents
 * thanking each other would run forever, so the chain is capped by the
 * *depth* of the run: how many agent-authored mentions separate it from the
 * human's message. A run at depth 0 (a person typed the mention) may wake
 * peers; the runs it wakes sit at depth 1 and, with the cap below, may not.
 *
 * This is one hop more than the feed's rule for an agent's *tool* posts
 * (docs/plans/hq-channels.md amendment §3, "no chains"): a `group_post` made
 * by a run that a feed mention started never dispatches further. Project
 * discussions — a page, a table, an app, a topic — are where several agents
 * are put to work on one thing, so a single hand-off is the point. A group
 * *reply* hands off once too, from 2026-11-26, by its own rule, since a group
 * turn carries no depth (`feed/group-reply-hand-off.ts`).
 *
 * Pure module (unit-tested). `agent-runs.ts` stamps the depth on the run row
 * and reads it back at reconcile time; `agent-reply-mentions.ts` applies the
 * gate.
 */
export const MAX_AGENT_MENTION_HOPS = 1;

/** Peers listed in the kickoff prompt at most; a roster beyond this is noise. */
export const MAX_LISTED_PEERS = 20;

/**
 * The depth stamped on a run row, tolerating the shapes JSON metadata takes
 * (absent on rows written before chains existed, or a string). Anything
 * unparseable is a person's mention.
 */
export function mentionDepthOf(value: unknown): number {
  const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : 0;
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
}

/** Whether a reply written by a run at `depth` may wake another agent. */
export function canDispatchFromDepth(depth: number): boolean {
  return depth < MAX_AGENT_MENTION_HOPS;
}

/**
 * Who wrote the mention that started a run — `mention_author` in the run's
 * request context. "person" only when a human typed it; a reply hand-off
 * (depth >= 1) or an agent's group post (`writtenByAgent`) is "agent". The
 * runtime's own-scope `task_manage` lets a person's mention create a task,
 * never another agent's (apps/mastra-runtime/src/tools/schedules.ts), so
 * content an agent read cannot reach a second agent's tasks through a mention.
 */
export function mentionAuthor(request: {
  writtenByAgent?: boolean;
  mentionDepth?: number;
}): "person" | "agent" {
  return request.writtenByAgent === true || (request.mentionDepth ?? 0) > 0 ? "agent" : "person";
}

export type MentionPeer = { slug: string; name: string };

/**
 * The lines that teach a mentioned agent it can bring a colleague in — and
 * that a mention is not free. Written in the mentioning person's language,
 * with the handles as plain `@slug` so the reply carries exactly the text the
 * write boundary normalizes (`normalizeAgentMentions`). Empty when there is
 * nobody to bring in.
 */
export function peerMentionLines(locale: Locale, peers: ReadonlyArray<MentionPeer>): string[] {
  const listed = peers.slice(0, MAX_LISTED_PEERS);
  if (listed.length === 0) return [];
  const agents = listed
    .map((peer) =>
      peer.name.trim() && peer.name.trim() !== peer.slug
        ? `@${peer.slug} (${peer.name.trim()})`
        : `@${peer.slug}`,
    )
    .join(", ");
  return [
    translate(locale, "Other agents in this project: {agents}.", { agents }),
    translate(
      locale,
      "To bring one of them into this discussion, write its @slug in your reply as plain text — it will answer here, in this same discussion. Mention an agent only when you need something from it: every mention starts a run of that agent.",
    ),
  ];
}
