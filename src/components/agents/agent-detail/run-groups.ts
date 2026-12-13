/**
 * Collapsing an agent's background runs into the conversations they happened
 * in. Pure — no React, no I/O — so the rule that decides what counts as one
 * conversation can be read and tested on its own.
 */

/** One row of `/api/agents/<id>/runs` — a control-plane background run. */
export type AgentRun = {
  id: string;
  triggerKind: string;
  taskTriggerKind: string | null;
  /** For `project_artifact` runs: `page`, `table` or `app`. */
  artifactAnchorKind: string | null;
  status: string;
  sessionId: string | null;
  taskTicketId: string | null;
  title: string | null;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  lastError: string | null;
};

/** The runs of one conversation, newest-first, with the newest one's time. */
export type RunGroup = {
  /** Stable across reloads and page merges: the session, or the lone run. */
  id: string;
  at: string | null;
  runs: AgentRun[];
};

/** When a run last did anything — what its row sorts and reads by. */
export function runTimestamp(run: AgentRun): string | null {
  return run.completedAt ?? run.startedAt ?? run.createdAt;
}

/**
 * Runs that share a backing session are one conversation, so they collapse
 * into one group.
 *
 * Grouping on `sessionId` rather than on the anchor is enough because the two
 * families of run already differ there on purpose. A discussion surface (feed
 * group, project topic, artifact comment, task mention) and an app action
 * reuse one session per anchor so the agent keeps its footing across mentions
 * (`resolveSession` in src/lib/discussion/agent-runs.ts); a task run rotates
 * its session every run so one day's tool results can't accumulate into the
 * next. A daily schedule therefore still lists one row per execution, and only
 * the genuinely repeated thread collapses. A run that never got a session — it
 * failed before one was resolved — stands alone.
 *
 * Input order is preserved (the API returns newest-created first), so both the
 * groups and the runs inside them stay newest-first.
 */
export function groupRunsBySession(runs: AgentRun[]): RunGroup[] {
  const bySession = new Map<string, RunGroup>();
  const groups: RunGroup[] = [];
  for (const run of runs) {
    const at = runTimestamp(run);
    const key = run.sessionId ? `session:${run.sessionId}` : `run:${run.id}`;
    const existing = bySession.get(key);
    if (existing) {
      existing.runs.push(run);
      // A long run can settle after a shorter one that started later, so the
      // group reads by the max of its runs' times, not by its first row's.
      if (at && (!existing.at || at > existing.at)) existing.at = at;
      continue;
    }
    const group: RunGroup = { id: key, at, runs: [run] };
    bySession.set(key, group);
    groups.push(group);
  }
  return groups;
}
