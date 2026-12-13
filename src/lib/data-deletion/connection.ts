import "server-only";

import { captureHandledError } from "@/lib/observability/sentry-server";
import { supabaseAdmin } from "@/lib/supabase/server";

import { enqueueDeletion, listConversationIds } from "./index";

/**
 * Record that what an agent stored from one connection must go
 * (docs/data-deletion.md): a `connection` job that removes the payloads of
 * that connection's tools from the agent's conversations, activity records,
 * run logs and archives, and keeps everything else.
 *
 * Does not throw unless `strict`. Its callers have already done the thing
 * that makes the deletion owed (the disconnect happened, the provider refused
 * the token), so an unrecorded deletion is reported instead of undoing that.
 * Returns null when there is no such agent: its own deletion covers it.
 */
export async function recordConnectionDataDeletion(input: {
  tenantId: string;
  agentId: string;
  /** The connection lane, for the record (`youtube`, `tiktok`). */
  lane: string;
  /** Tool id prefixes whose stored payloads go. */
  toolPrefixes: readonly string[];
  /** `disconnect`, `revoked_at_provider`, `retention`, `request`. */
  reason: string;
  /** Only data older than this ISO time (a provider's storage limit). */
  before?: string;
  requestedBy?: string | null;
  /**
   * Throw instead of reporting when the job can't be recorded, for a caller
   * that can be asked again (a webhook the provider redelivers).
   */
  strict?: boolean;
}): Promise<string | null> {
  try {
    const { data: agent, error } = await supabaseAdmin()
      .from("agents")
      .select("slug")
      .eq("tenant_id", input.tenantId)
      .eq("id", input.agentId)
      .maybeSingle();
    if (error) throw new Error(`agent lookup failed: ${error.message}`);
    // No agent: it was deleted, and its own deletion covers everything it had.
    if (!agent) return null;
    const job = await enqueueDeletion({
      tenantId: input.tenantId,
      scope: "connection",
      reason: input.reason,
      requestedBy: input.requestedBy,
      target: {
        agentSlug: agent.slug,
        agentId: input.agentId,
        lane: input.lane,
        toolPrefixes: [...input.toolPrefixes],
        threadIds: await listConversationIds({ tenantId: input.tenantId, agentId: input.agentId }),
        ...(input.before ? { before: input.before } : {}),
      },
    });
    return job.id;
  } catch (error) {
    if (input.strict) throw error;
    console.error(`[${input.lane}] could not record the data deletion (${input.reason}) for agent ${input.agentId}`, error);
    captureHandledError(error, {
      route: `${input.lane}:data-deletion`,
      tags: { deletion_reason: input.reason, agent_id: input.agentId },
    });
    return null;
  }
}
