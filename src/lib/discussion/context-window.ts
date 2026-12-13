/**
 * How much of a discussion an `@`-mentioned agent is handed with the mention.
 *
 * The mention's kickoff prompt carries the conversation so far, and for a peer
 * agent's reply this window is the *only* way it ever arrives: an agent's
 * memory thread holds its own turns on the anchor, never another agent's. So
 * the per-message limits below are about agent-to-agent legibility; the
 * kickoff budget is what keeps the whole prompt inside the agent's context.
 *
 * Pure module (unit-tested). `agent-runs.ts` owns the query that fills it.
 */

/**
 * Messages of prior context handed to the agent with the mention.
 *
 * Applies to every discussion surface at once — a page, table or app channel,
 * a Project topic, a task's discussion, a feed group.
 */
export const CONTEXT_MESSAGE_LIMIT = 30;

/**
 * How much of one prior message survives into that context once the kickoff
 * budget no longer has room for it whole.
 *
 * A considered reply is usually the longest message in a discussion, so a
 * tight cut lands hardest on exactly the line that most needed to arrive
 * whole.
 */
export const CONTEXT_MESSAGE_CHARS = 1_000;

/**
 * Characters one kickoff may spend on the mentioning message plus its context.
 *
 * The runtime's token limiter keeps an agent's input under half its model's
 * window — 100k tokens on the smallest we run (an agent still on Claude Haiku
 * 4.5, and any unrecognized model) — and trims "best-fit": a message too big
 * for what is left is skipped WHOLE, silently, while older ones that fit still go. A
 * kickoff over the budget is therefore not cut, it vanishes, and the agent
 * answers from older history without ever seeing the request.
 *
 * 60k characters is at most ~60k tokens even for CJK text (about one token
 * per character at worst), which leaves room for the system prompt and some
 * history on that 100k floor; every catalog model's budget is 500k.
 * The mentioning message always arrives
 * whole (it is at most `MAX_DISCUSSION_MESSAGE_CHARS`, below this); the
 * context gets what it leaves.
 */
export const KICKOFF_CHAR_BUDGET = 60_000;

/**
 * One prior message, cut to {@link CONTEXT_MESSAGE_CHARS} with an explicit
 * ellipsis when it didn't fit.
 *
 * The marker is the point: a silent cut reads as a complete message, so an
 * agent answers confidently from half of one. Marked, it can tell it holds a
 * fragment and go read the source. Cut on characters, because this feeds a
 * prompt rather than a UI.
 */
export function clipContextMessage(text: string): string {
  return text.length > CONTEXT_MESSAGE_CHARS
    ? `${text.slice(0, CONTEXT_MESSAGE_CHARS)}…`
    : text;
}

/**
 * Fit prior messages (oldest first) into `budget` characters, newest first:
 * each arrives whole while it fits; from the first one that doesn't, it and
 * everything older are clipped (see {@link clipContextMessage}) while THOSE
 * fit; the rest — the oldest — are left out. Returned oldest first.
 *
 * Newest-first because the message just before a mention is the one it is
 * most likely about ("@PM summarize the above" right after a long paste).
 */
export function fitContextWindow(texts: readonly string[], budget: number): string[] {
  let remaining = Math.max(0, budget);
  let whole = true;
  const kept: string[] = [];
  for (let index = texts.length - 1; index >= 0; index -= 1) {
    const text = texts[index];
    if (whole && text.length <= remaining) {
      kept.push(text);
      remaining -= text.length;
      continue;
    }
    whole = false;
    const clipped = clipContextMessage(text);
    if (clipped.length > remaining) break;
    kept.push(clipped);
    remaining -= clipped.length;
  }
  return kept.reverse();
}
