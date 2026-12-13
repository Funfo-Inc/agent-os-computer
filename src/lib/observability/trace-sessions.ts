import type { TraceSpan } from "./trace-normalize";

/** Database session IDs are UUIDs; internal run/evaluation thread IDs are not. */
export function isTraceSessionId(id: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
}

/**
 * Only routing metadata identifies a conversation; never inspect input/output.
 * Keep internal IDs too: an unresolved audience must still deny content access
 * even when another field on the same trace names a readable conversation.
 */
export function traceSessionIds(span: TraceSpan): string[] {
  const ids = new Set<string>();
  for (const value of [span, span.metadata, span.attributes, span.requestContext, span.runtimeContext]) {
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const record = value as Record<string, unknown>;
    for (const key of ["sessionId", "session_id", "threadId", "thread_id"]) {
      const id = record[key];
      if (typeof id === "string" && id.trim()) ids.add(id.trim());
    }
  }
  return [...ids];
}
