import "server-only";

import type { supabaseAdmin } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/types";

import type { ClientAuth } from "./auth";
import {
  USAGE_MAX_GROUPS,
  emptyUsage,
  parseUsageReport,
  renderUsage,
  renderUsageGroups,
  summarizeCalls,
  type PublicUsage,
  type PublicUsageGroup,
  type StoredUsageRow,
  type SummaryRow,
  type UsageGroup,
  type UsageQuery,
} from "./usage-rules";

/**
 * A reply's token usage, kept and read (docs/client-api.md "Usage"). The
 * rules are in `usage-rules.ts` and the prices in `model-prices.ts`; this
 * file is the database around them.
 */

type SupabaseAdmin = ReturnType<typeof supabaseAdmin>;

const USAGE_COLUMNS =
  "provider, model, model_calls, input_tokens, cached_input_tokens, cache_write_tokens, output_tokens, reasoning_tokens, cost_usd";

/**
 * Keep what the agent computer reported with a turn's `complete` call. Only a
 * turn in a client's conversation is kept: nobody is billed for a group or a
 * project of ours.
 *
 * Called before the turn is ended, so the event that says it ended carries
 * the usage. It never throws: a turn must end whether or not its usage could
 * be kept (and until the migration is applied, the table is not there).
 * A second report for a turn changes nothing: the agent computer repeats the
 * call until it is answered.
 */
export async function saveTurnUsage(admin: SupabaseAdmin, turnId: string, report: unknown): Promise<void> {
  try {
    const rows = summarizeCalls(parseUsageReport(report));
    if (rows.length === 0) return;
    const { data: turn } = await admin
      .from("agent_turns")
      .select("id, surface, agent_slug, trigger_message_id, client_conversation_id")
      .eq("id", turnId)
      .maybeSingle();
    if (!turn || turn.surface !== "client" || !turn.client_conversation_id) return;
    const [{ data: conversation }, { data: trigger }] = await Promise.all([
      admin
        .from("client_conversations")
        .select("id, external_id, client_computer_id")
        .eq("id", turn.client_conversation_id)
        .maybeSingle(),
      admin.from("client_messages").select("author_external_id").eq("id", turn.trigger_message_id).maybeSingle(),
    ]);
    if (!conversation) return;
    const { data: computer } = await admin
      .from("api_client_computers")
      .select("id, client_id, mode")
      .eq("id", conversation.client_computer_id)
      .maybeSingle();
    if (!computer) return;

    const { error } = await admin.from("client_turn_usage").upsert(
      rows.map((row) => ({
        turn_id: turn.id,
        provider: row.provider,
        model: row.model,
        client_id: computer.client_id,
        mode: computer.mode,
        client_computer_id: computer.id,
        conversation_id: conversation.id,
        conversation_external_id: conversation.external_id,
        agent_slug: turn.agent_slug,
        author_external_id: trigger?.author_external_id ?? null,
        model_calls: row.modelCalls,
        input_tokens: row.inputTokens,
        cached_input_tokens: row.cachedInputTokens,
        cache_write_tokens: row.cacheWriteTokens,
        output_tokens: row.outputTokens,
        reasoning_tokens: row.reasoningTokens,
        cost_usd: row.costUsd,
        calls: row.calls as unknown as Json,
      })),
      { onConflict: "turn_id,provider,model", ignoreDuplicates: true },
    );
    if (error) console.warn(`[client-api] usage_not_saved turn=${turnId} reason=${error.message}`);
  } catch (error) {
    console.warn(`[client-api] usage_not_saved turn=${turnId} reason=${error instanceof Error ? error.message : String(error)}`);
  }
}

/**
 * A turn's usage. Null when nothing was reported for it (an agent computer
 * older than 0.310.0, a turn that ended before it ran), and when the table
 * cannot be read: a turn is still worth answering without it.
 */
export async function loadTurnUsage(admin: SupabaseAdmin, turnId: string): Promise<PublicUsage | null> {
  try {
    const { data, error } = await admin.from("client_turn_usage").select(USAGE_COLUMNS).eq("turn_id", turnId);
    if (error) return null;
    return renderUsage((data ?? []) as StoredUsageRow[]);
  } catch {
    return null;
  }
}

export type UsageSummary = {
  from: string;
  to: string;
  timezone: string;
  group_by: UsageGroup | null;
  /** Everything in the stretch asked for, whatever the grouping. */
  total: PublicUsage & { turns: number };
  groups: PublicUsageGroup[];
  /** More groups exist than one answer carries: ask for a shorter stretch. */
  has_more: boolean;
};

async function summaryRows(
  admin: SupabaseAdmin,
  auth: ClientAuth,
  query: UsageQuery,
  group: UsageGroup | null,
): Promise<SummaryRow[]> {
  const { data, error } = await admin.rpc("client_usage_summary", {
    p_client: auth.clientId,
    p_mode: auth.mode,
    p_from: query.from,
    p_to: query.to,
    p_group: group,
    p_computer: query.computerId,
    p_conversation: query.conversation,
    p_agent: query.agent,
    p_author: query.author,
    p_timezone: query.timezone,
    p_limit: USAGE_MAX_GROUPS,
  });
  if (error) throw new Error(`client_usage_summary failed: ${error.message}`);
  return (data ?? []) as SummaryRow[];
}

/** `GET /usage`: the key's usage in a stretch of time, as a total and, when asked, per group. */
export async function loadUsageSummary(admin: SupabaseAdmin, auth: ClientAuth, query: UsageQuery): Promise<UsageSummary> {
  const [totalRows, groupRows] = await Promise.all([
    summaryRows(admin, auth, query, null),
    query.groupBy ? summaryRows(admin, auth, query, query.groupBy) : Promise.resolve([] as SummaryRow[]),
  ]);
  const total = renderUsage(totalRows);
  return {
    from: query.from,
    to: query.to,
    timezone: query.timezone,
    group_by: query.groupBy,
    total: { turns: Number(totalRows[0]?.turns ?? 0), ...(total ?? emptyUsage()) },
    groups: query.groupBy ? renderUsageGroups(query.groupBy, groupRows) : [],
    has_more: groupRows.some((row) => row.more === true),
  };
}
