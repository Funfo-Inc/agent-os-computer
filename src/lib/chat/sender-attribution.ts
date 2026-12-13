/**
 * Who sent each user message in a shared thread, and how long its run took.
 *
 * The agent computer's memory rows carry no sender: a user message is stored
 * the same way whether the owner or a shared member pressed send. The control
 * plane does know — the chat route stamps `created_by` on the
 * `background_agent_runs` row it inserts for every send — so attribution is a
 * join between the two by time. This module holds the pure parts of that join
 * (the query window, the pairing, and the profile fields) so the messages
 * route and the transcript can share them and the pairing can be tested
 * without a database.
 */

export type RunAttributionRow = {
  id: string;
  created_at: string;
  created_by: string | null;
};

export type RunTimingRow = {
  status: string;
  created_at: string;
  completed_at: string | null;
};

/**
 * How long a finished run took, from the send to the end of the answer: the
 * wait the person who sent it actually sat through. Null for a run that is
 * still going, or one that stopped or failed — its turn shows no finished
 * activity to put a time on.
 */
export function runDurationMs(run: RunTimingRow): number | null {
  if (run.status !== "succeeded" || !run.completed_at) return null;
  const ms = Date.parse(run.completed_at) - Date.parse(run.created_at);
  // The finish time can come from the agent computer's clock; a sub-second
  // run on a slightly fast Postgres clock would otherwise go negative.
  return Number.isFinite(ms) ? Math.max(0, ms) : null;
}

export type TimestampedMessage = { created_at: string };

/**
 * How far apart a run row and its user message may sit and still pair. The
 * run row is inserted before the send is handed to the agent computer, which
 * commits the user message when the turn actually starts — usually within a
 * second, but a backed-up box can hold a queued send for minutes.
 */
export const RUN_MATCH_WINDOW_MS = 30 * 60 * 1000;

/**
 * The `created_at` range the run query should cover for a page of user
 * messages: the page's own span, padded by the match window on both ends so
 * the first message's run (inserted just before it) and a late commit at the
 * tail are both in reach. Null when no message carries a usable timestamp.
 *
 * Querying by range rather than "the first N runs of the session" is what
 * keeps long threads honest: the transcript serves its newest messages, and
 * their runs are the session's newest rows, not its oldest.
 */
export function runQueryWindow(
  messages: readonly TimestampedMessage[],
  padMs: number = RUN_MATCH_WINDOW_MS,
): { from: string; to: string } | null {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const message of messages) {
    const time = Date.parse(message.created_at);
    if (!Number.isFinite(time)) continue;
    if (time < min) min = time;
    if (time > max) max = time;
  }
  if (!Number.isFinite(min)) return null;
  return {
    from: new Date(min - padMs).toISOString(),
    to: new Date(max + padMs).toISOString(),
  };
}

/**
 * Pair user messages with run rows, one run per message, preserving order.
 *
 * Both lists are chronological and each run commits at most one user message,
 * so the true pairing never crosses. A nearest-timestamp pick ignores that and
 * mislabels two members' back-to-back sends whenever the agent computer
 * commits their messages late: the run rows are seconds apart, the commits
 * minutes later, and each message's nearest run is the other member's. Order
 * alone is not enough either — a send that failed before its message landed
 * leaves a run with no message, and pairing it with the next message shifts
 * every attribution after it.
 *
 * So this is a minimum-cost monotone alignment: a pair costs its time gap and
 * is only allowed inside the window, leaving a run or a message unpaired costs
 * more than any allowed pair, and the cheapest alignment wins. A message with
 * no run inside the window comes back null — unattributed, never guessed from
 * whatever run happened to be left over.
 */
export function matchRunsToUserMessages<Run extends RunAttributionRow>(
  messages: readonly TimestampedMessage[],
  runs: readonly Run[],
  windowMs: number = RUN_MATCH_WINDOW_MS,
): Array<Run | null> {
  const messageTimes = messages.map((message) => Date.parse(message.created_at));
  const runTimes = runs.map((run) => Date.parse(run.created_at));
  const rows = messages.length;
  const cols = runs.length;
  // Skipping costs more than any pair inside the window, so the alignment
  // pairs as many messages as it can and only then minimises the gaps.
  const skipCost = windowMs + 1;

  const pairCost = (i: number, j: number): number | null => {
    const gap = Math.abs(messageTimes[i] - runTimes[j]);
    return Number.isFinite(gap) && gap <= windowMs ? gap : null;
  };

  // cost[i][j] = cheapest alignment of messages[0..i) with runs[0..j).
  const cost: number[][] = [];
  for (let i = 0; i <= rows; i += 1) {
    cost.push(new Array<number>(cols + 1).fill(0));
    cost[i][0] = i * skipCost;
  }
  for (let j = 1; j <= cols; j += 1) cost[0][j] = j * skipCost;
  for (let i = 1; i <= rows; i += 1) {
    for (let j = 1; j <= cols; j += 1) {
      let best = Math.min(cost[i - 1][j], cost[i][j - 1]) + skipCost;
      const pair = pairCost(i - 1, j - 1);
      if (pair !== null) best = Math.min(best, cost[i - 1][j - 1] + pair);
      cost[i][j] = best;
    }
  }

  const out: Array<Run | null> = new Array<Run | null>(rows).fill(null);
  let i = rows;
  let j = cols;
  while (i > 0 && j > 0) {
    const pair = pairCost(i - 1, j - 1);
    if (pair !== null && cost[i][j] === cost[i - 1][j - 1] + pair) {
      out[i - 1] = runs[j - 1];
      i -= 1;
      j -= 1;
      continue;
    }
    if (cost[i][j] === cost[i][j - 1] + skipCost) {
      j -= 1;
      continue;
    }
    i -= 1;
  }
  return out;
}

/**
 * The auth-user fields the transcript labels a sender with. Shaped to accept
 * both the admin API's user record and the browser session's, so the server
 * (labelling stored messages) and the client (labelling the message it just
 * sent) resolve a person the same way.
 */
export type AuthUserLike = {
  email?: string | null;
  user_metadata?: Record<string, unknown> | null;
};

function trimmedString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** Display name: the chosen username, then the provider's full name, then email. */
export function senderDisplayName(user: AuthUserLike): string | null {
  const meta = user.user_metadata ?? {};
  return (
    trimmedString(meta.username) ??
    trimmedString(meta.full_name) ??
    trimmedString(meta.name) ??
    trimmedString(user.email)
  );
}

/** Profile picture: `avatar_url` (GitHub, Supabase) or `picture` (Google). */
export function senderAvatarUrl(user: AuthUserLike): string | null {
  const meta = user.user_metadata ?? {};
  return trimmedString(meta.avatar_url) ?? trimmedString(meta.picture);
}
