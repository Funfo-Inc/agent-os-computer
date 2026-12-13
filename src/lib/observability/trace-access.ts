import "server-only";

import { getSessionAccess } from "@/lib/chat/session-access";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { TaskTenantRole } from "@/lib/tasks/access";
import type { TraceSpan } from "./trace-normalize";
import { isTraceSessionId, traceSessionIds } from "./trace-sessions";

/** Ids that say whose run it was (the Audit user column), never content. */
const ID_KEYS = [
  "sessionId", "session_id", "threadId", "thread_id", "resourceId", "resource_id",
  "userId", "user_id", "userEmail", "user_email",
];
/** What ran and what it cost. Leaves out an agent span's instructions and tool list. */
const FACT_KEYS = [
  "model", "modelId", "model_id", "provider", "usage",
  "inputTokens", "outputTokens", "totalTokens", "promptTokens", "completionTokens",
  "input_tokens", "output_tokens", "total_tokens", "prompt_tokens", "completion_tokens",
  "finishReason", "toolId", "toolType", "success",
];
/** An error's kind, never its message: messages quote tool output. */
const ERROR_KEYS = ["id", "domain", "category", "name"];

/**
 * A span of a conversation the viewer can't read: who ran which agent, when,
 * on which model, with what tokens and outcome. Prompts, replies, tool data
 * and error messages are dropped. Unknown top-level fields pass through
 * because the Audit normalizers and the export emit named fields only.
 */
export function redactTraceSpan<T extends TraceSpan>(span: T): T {
  return {
    ...span,
    input: undefined,
    output: undefined,
    error: pickKeys(span.error, ERROR_KEYS),
    attributes: pickKeys(span.attributes, FACT_KEYS),
    metadata: pickKeys(span.metadata, ID_KEYS),
    requestContext: pickKeys(span.requestContext, ID_KEYS),
    runtimeContext: pickKeys(span.runtimeContext, ID_KEYS),
    private: true,
  };
}

/**
 * A trace inherits its conversation's audience, never the viewer's admin
 * role. Traces the viewer can't read stay listed (the Audit lists and totals
 * still add up) but come back redacted.
 */
export async function scopeTraceSpans<T extends TraceSpan>(
  spans: T[],
  input: { tenantId: string; userId: string; role?: TaskTenantRole },
  mayReadSession: (sessionId: string) => Promise<boolean> = async (sessionId) => {
    const result = await getSessionAccess(supabaseAdmin(), {
      tenantId: input.tenantId, userId: input.userId, tenantRole: input.role, sessionId,
      // A trace is a read of its conversation: the agent's owner sees one in
      // full where the agent's "Share chat history" switch covers the chat.
      allowOwnerHistory: true,
    });
    if (!result.ok && result.status === 500) throw new Error(result.error);
    return result.ok;
  },
): Promise<T[]> {
  const access = new Map<string, boolean>();
  const ids = [...new Set(spans.flatMap(traceSessionIds))];
  // Bound database concurrency, including a 20k-row export.
  for (let offset = 0; offset < ids.length; offset += 10) {
    await Promise.all(ids.slice(offset, offset + 10).map(async (id) => {
      // Runtime-only threads (agent-run-…, eval-…) have no chat_sessions
      // row. Querying that UUID column with one aborts the entire trace page.
      // Deny their content without dropping their audience from the checks.
      access.set(id, isTraceSessionId(id) && await mayReadSession(id));
    }));
  }
  const groups = new Map<string, T[]>();
  for (const span of spans) {
    if (!span.traceId) continue;
    const group = groups.get(span.traceId) ?? [];
    group.push(span);
    groups.set(span.traceId, group);
  }
  const readable = new Set<string>();
  for (const [traceId, group] of groups) {
    const roots = group.filter((span) => !span.parentSpanId);
    // Unattributed/orphan traces and mixed-audience trees fail closed. A child
    // cannot grant access to a private root by mentioning a readable thread.
    if (roots.length === 0 || roots.some((span) => traceSessionIds(span).length === 0)) continue;
    const sessionIds = group.flatMap(traceSessionIds);
    if (sessionIds.every((id) => access.get(id) === true)) readable.add(traceId);
  }
  return spans.map((span) => (span.traceId && readable.has(span.traceId) ? span : redactTraceSpan(span)));
}

function pickKeys(value: unknown, keys: readonly string[]): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const kept = keys.filter((key) => record[key] !== undefined).map((key) => [key, record[key]]);
  return kept.length > 0 ? Object.fromEntries(kept) : undefined;
}
