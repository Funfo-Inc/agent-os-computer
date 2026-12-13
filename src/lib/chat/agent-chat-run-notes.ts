import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/types";

/**
 * What the run records say about each listed chat, for an agent that reviews
 * an agent's chats (`agent_chat_list`):
 *
 * - **Which chats are a task's run.** Every run of a task gets a chat of its
 *   own, owned by the person the run was for, so it lists as one of that
 *   person's chats. A review has to tell it from a person chatting.
 * - **Replies that failed.** A reply that failed or timed out leaves no
 *   message behind: the transcript shows a question with nothing after it,
 *   or nothing at all. The run record is the only place that says so.
 *
 * Only web chat and task replies have run records here. A reply in a channel
 * conversation (Lark, LINE, Slack, …) runs inside the agent computer and
 * leaves none, so a failure there is not listed. On a public LINE chat, a
 * reply that failed twice leaves a `[Not answered: …]` note in the transcript
 * instead (apps/mastra-runtime/src/line-turn-failure.ts).
 *
 * Read from (tenantId, sessionIds), and the ids come from `listAgentChats`,
 * which already decided the caller may read each of those chats.
 */

export type AgentChatFailedRun = {
  /** When the reply started. */
  at: string;
  status: "failed" | "timeout";
  /** The run's own error text, shortened. Null when none was kept. */
  error: string | null;
};

export type AgentChatRunNote = {
  task: { id: string; title: string | null } | null;
  failedRuns: AgentChatFailedRun[];
};

export const FAILED_RUNS_PER_CHAT = 5;
export const FAILED_RUN_ERROR_MAX_CHARS = 300;

const FAILED_STATUSES = ["failed", "timeout"] as const;
/** Ids per query: 200 ids in one `in.()` list makes an address some proxies refuse. */
const IDS_PER_QUERY = 100;
const FAILED_ROWS_PER_QUERY = 500;

type TaskRunRow = { session_id: string | null; task_ticket_id: string | null };
type FailedRunRow = {
  session_id: string | null;
  status: string;
  last_error: string | null;
  created_at: string;
};

export async function chatRunNotes(
  admin: SupabaseClient<Database>,
  input: {
    tenantId: string;
    sessionIds: readonly string[];
    /** Failed replies are listed only when they started in this window. */
    from?: string | null;
    to?: string | null;
  },
): Promise<Map<string, AgentChatRunNote>> {
  const notes = new Map<string, AgentChatRunNote>();
  const ids = [...new Set(input.sessionIds)];
  if (ids.length === 0) return notes;
  const noteFor = (sessionId: string): AgentChatRunNote => {
    let note = notes.get(sessionId);
    if (!note) {
      note = { task: null, failedRuns: [] };
      notes.set(sessionId, note);
    }
    return note;
  };

  const taskOf = new Map<string, string>();
  const failed: FailedRunRow[] = [];
  for (let start = 0; start < ids.length; start += IDS_PER_QUERY) {
    const chunk = ids.slice(start, start + IDS_PER_QUERY);
    let failedQuery = admin
      .from("background_agent_runs")
      .select("session_id, status, last_error, created_at")
      .eq("tenant_id", input.tenantId)
      .in("status", [...FAILED_STATUSES])
      .in("session_id", chunk);
    if (input.from) failedQuery = failedQuery.gte("created_at", input.from);
    if (input.to) failedQuery = failedQuery.lte("created_at", input.to);
    const [taskRuns, failedRuns] = await Promise.all([
      admin
        .from("background_agent_runs")
        .select("session_id, task_ticket_id")
        .eq("tenant_id", input.tenantId)
        .eq("trigger_kind", "task_ticket")
        .not("task_ticket_id", "is", null)
        .in("session_id", chunk),
      failedQuery.order("created_at", { ascending: false }).limit(FAILED_ROWS_PER_QUERY),
    ]);
    if (taskRuns.error) throw new Error(taskRuns.error.message);
    if (failedRuns.error) throw new Error(failedRuns.error.message);
    for (const row of (taskRuns.data ?? []) as TaskRunRow[]) {
      if (row.session_id && row.task_ticket_id) taskOf.set(row.session_id, row.task_ticket_id);
    }
    failed.push(...((failedRuns.data ?? []) as FailedRunRow[]));
  }

  const titles = new Map<string, string | null>();
  const ticketIds = [...new Set(taskOf.values())];
  for (let start = 0; start < ticketIds.length; start += IDS_PER_QUERY) {
    const { data, error } = await admin
      .from("task_tickets")
      .select("id, title")
      .eq("tenant_id", input.tenantId)
      .in("id", ticketIds.slice(start, start + IDS_PER_QUERY));
    if (error) throw new Error(error.message);
    for (const row of (data ?? []) as Array<{ id: string; title: string | null }>) {
      titles.set(row.id, row.title?.trim() || null);
    }
  }
  for (const [sessionId, ticketId] of taskOf) {
    noteFor(sessionId).task = { id: ticketId, title: titles.get(ticketId) ?? null };
  }

  // Newest first within each chat, and no more than a few: a chat that failed
  // twenty times in an hour says so with five.
  failed.sort((a, b) => b.created_at.localeCompare(a.created_at));
  for (const row of failed) {
    if (!row.session_id) continue;
    if (row.status !== "failed" && row.status !== "timeout") continue;
    const note = noteFor(row.session_id);
    if (note.failedRuns.length >= FAILED_RUNS_PER_CHAT) continue;
    note.failedRuns.push({ at: row.created_at, status: row.status, error: shortError(row.last_error) });
  }
  return notes;
}

function shortError(value: string | null): string | null {
  const text = value?.replace(/\s+/g, " ").trim();
  if (!text) return null;
  return text.length > FAILED_RUN_ERROR_MAX_CHARS ? `${text.slice(0, FAILED_RUN_ERROR_MAX_CHARS)}…` : text;
}
