type TraceCounts = { slug: string | null; total: number; errors: number };
type BackgroundCounts = {
  slug: string | null; total: number; failed: number;
  failedChats?: number; failedChatSessionId?: string | null;
};
export type MergedAgentRunCounts = {
  total: number; errors: number; failedRuns: number; slug: string;
  failedChats: number; failedChatSessionId: string | null;
};

/** A background run can appear in both sources. Preserve the existing max
 *  rule, matching only stable slugs so namesakes cannot share run counts. */
export function mergeAgentRunCounts(traces: TraceCounts[], background: BackgroundCounts[]) {
  const counts = new Map<string, MergedAgentRunCounts>();
  for (const agent of traces) {
    if (!agent.slug) continue;
    counts.set(agent.slug, {
      total: agent.total, errors: agent.errors, failedRuns: 0, slug: agent.slug,
      failedChats: 0, failedChatSessionId: null,
    });
  }
  for (const agent of background) {
    if (!agent.slug) continue;
    const current = counts.get(agent.slug);
    counts.set(agent.slug, {
      total: Math.max(current?.total ?? 0, agent.total),
      errors: current?.errors ?? 0,
      failedRuns: agent.failed,
      slug: agent.slug,
      failedChats: agent.failedChats ?? 0,
      failedChatSessionId: agent.failedChatSessionId ?? null,
    });
  }
  return counts;
}

/**
 * The Runs total that agrees with the per-agent column: every agent counts the
 * larger of its two sources (as in `mergeAgentRunCounts`), and runs no agent
 * can be matched to count once, from whichever source saw more of them.
 */
export function totalAgentRuns(traces: TraceCounts[], background: BackgroundCounts[]): number {
  let total = 0;
  for (const counts of mergeAgentRunCounts(traces, background).values()) total += counts.total;
  const unmatched = (rows: { slug: string | null; total: number }[]) =>
    rows.reduce((sum, row) => sum + (row.slug ? 0 : row.total), 0);
  return total + Math.max(unmatched(traces), unmatched(background));
}
