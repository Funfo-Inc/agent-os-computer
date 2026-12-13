import "server-only";

import {
  YOUTUBE_AGED_TOOL_PREFIXES,
  YOUTUBE_AGING_INTERVAL_DAYS,
  YOUTUBE_TOOL_PREFIXES,
  youtubeAgingCutoff,
  youtubeConsentCheckDue,
} from "@/lib/connections/youtube-data-rules";
import { recordConnectionDataDeletion } from "@/lib/data-deletion/connection";
import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * What the YouTube connection owes the deletion engine (docs/data-deletion.md,
 * "YouTube"): a job when the person disconnects, a job when Google says the
 * consent is gone, and a weekly job that ages out stored results.
 */

export type YoutubeDeletionReason =
  /** Disconnected in Agent OS: delete within 7 days. */
  | "disconnect"
  /** Access was removed in the Google account: delete within 30 days. */
  | "revoked_at_provider"
  /** Stored results older than the cutoff: refresh or delete within 30 days. */
  | "retention";

/**
 * Record that an agent's stored YouTube data must go. Never throws: the
 * disconnect or the token refresh that called it has already happened, and an
 * unrecorded deletion is reported instead.
 */
export async function recordYoutubeDataDeletion(input: {
  tenantId: string;
  agentId: string;
  reason: YoutubeDeletionReason;
  requestedBy?: string | null;
  now?: Date;
}): Promise<string | null> {
  const aging = input.reason === "retention";
  return recordConnectionDataDeletion({
    tenantId: input.tenantId,
    agentId: input.agentId,
    lane: "youtube",
    toolPrefixes: aging ? YOUTUBE_AGED_TOOL_PREFIXES : YOUTUBE_TOOL_PREFIXES,
    reason: input.reason,
    requestedBy: input.requestedBy,
    ...(aging ? { before: youtubeAgingCutoff(input.now) } : {}),
  });
}

/** Was an aging job recorded for this agent within the interval? */
async function agedRecently(tenantId: string, agentId: string, now: Date): Promise<boolean> {
  const since = new Date(now.getTime() - YOUTUBE_AGING_INTERVAL_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const { count, error } = await supabaseAdmin()
    .from("data_deletion_jobs")
    .select("id", { count: "exact", head: true })
    .eq("tenant_id", tenantId)
    .eq("scope", "connection")
    .eq("reason", "retention")
    .eq("target->>agentId", agentId)
    .eq("target->>lane", "youtube")
    .gte("created_at", since);
  if (error) throw new Error(`could not read aging jobs: ${error.message}`);
  return (count ?? 0) > 0;
}

export type YoutubeSweepResult = {
  connections: number;
  /** Consents re-checked with Google this pass. */
  checked: number;
  /** Of those, the ones Google no longer accepts. */
  revoked: number;
  /** Aging jobs recorded this pass. */
  aged: number;
  errors: string[];
};

/**
 * The daily pass over every YouTube connection.
 *
 * 1. Re-check a consent whose token has not been refreshed for a week, by
 *    refreshing it. A refresh Google refuses for good means access was
 *    removed in the Google account; `mintYoutubeAccessToken` marks the
 *    connection and records the deletion.
 * 2. Once a week per agent, record an aging job for results older than the
 *    cutoff.
 *
 * `mint` is passed in because this module is imported by the one that
 * defines it.
 */
export async function sweepYoutubeConnections(input: {
  mint: (tenantId: string, agentId: string) => Promise<{ ok: boolean; status?: number }>;
  now?: Date;
  budgetMs?: number;
}): Promise<YoutubeSweepResult> {
  const now = input.now ?? new Date();
  const started = Date.now();
  const result: YoutubeSweepResult = { connections: 0, checked: 0, revoked: 0, aged: 0, errors: [] };
  const { data: rows, error } = await supabaseAdmin()
    .from("tenant_llm_oauth_creds")
    .select("tenant_id, agent_id, updated_at")
    .eq("provider", "youtube")
    .eq("status", "active")
    .not("agent_id", "is", null)
    .order("updated_at", { ascending: true })
    .limit(1000);
  if (error) throw new Error(`could not list YouTube connections: ${error.message}`);
  result.connections = rows?.length ?? 0;

  for (const row of rows ?? []) {
    if (input.budgetMs !== undefined && Date.now() - started > input.budgetMs) break;
    const tenantId = row.tenant_id as string;
    const agentId = row.agent_id as string;
    try {
      if (youtubeConsentCheckDue(row.updated_at, now)) {
        result.checked += 1;
        const minted = await input.mint(tenantId, agentId);
        if (!minted.ok && minted.status === 409) {
          // The connection is marked and its data deletion recorded; there is
          // nothing left to age for it.
          result.revoked += 1;
          continue;
        }
      }
      if (!(await agedRecently(tenantId, agentId, now))) {
        const jobId = await recordYoutubeDataDeletion({ tenantId, agentId, reason: "retention", now });
        if (jobId) result.aged += 1;
      }
    } catch (error) {
      result.errors.push(`${agentId}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return result;
}
