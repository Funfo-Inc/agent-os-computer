import "server-only";

import { supabaseAdmin } from "@/lib/supabase/server";
import { isTraceSessionId, traceSessionIds } from "./trace-sessions";

/**
 * Shared trace-span normalization for the Audit surfaces. Extracted verbatim
 * from the live `/api/audit/traces` routes so the Archive lanes (Parquet
 * partitions on R2 — docs/plans/observability-history.md) produce
 * pixel-identical rows through the same UI components.
 */

export type TraceSpan = {
  traceId?: string;
  spanId?: string;
  parentSpanId?: string | null;
  name?: string;
  spanType?: unknown;
  isEvent?: boolean;
  input?: unknown;
  output?: unknown;
  error?: unknown;
  startedAt?: string;
  endedAt?: string;
  status?: string;
  threadId?: string;
  sessionId?: string;
  resourceId?: string;
  entityName?: string | null;
  entityId?: string | null;
  rootEntityName?: string | null;
  rootEntityId?: string | null;
  attributes?: unknown;
  metadata?: unknown;
  requestContext?: unknown;
  runtimeContext?: unknown;
  /** Set by `redactTraceSpan`: a conversation the viewer can't read. */
  private?: boolean;
};

export type UserTraceContext = {
  userId: string | null;
  userEmail: string | null;
  userLabel: string;
  sessionId: string | null;
};

export async function loadSessionLookup(input: {
  tenantId: string;
  currentUserId: string;
  currentUserEmail: string | null;
  spans: TraceSpan[];
}): Promise<Map<string, UserTraceContext>> {
  const sessionIds = [
    ...new Set(input.spans.map(extractSessionId).filter((id): id is string => Boolean(id))),
  ];
  if (sessionIds.length === 0) return new Map();

  const { data } = await supabaseAdmin()
    .from("chat_sessions")
    .select("id, user_id")
    .eq("tenant_id", input.tenantId)
    .in("id", sessionIds);

  const lookup = new Map<string, UserTraceContext>();
  for (const row of data ?? []) {
    const userId = typeof row.user_id === "string" ? row.user_id : null;
    const userEmail = userId === input.currentUserId ? input.currentUserEmail : null;
    lookup.set(row.id, {
      userId,
      userEmail,
      userLabel: formatTraceUser(userEmail, userId),
      sessionId: row.id,
    });
  }
  return lookup;
}

/** One row of the Traces list (AuditTraceRow shape). */
export function normalizeTrace(span: TraceSpan, sessionLookup: Map<string, UserTraceContext>) {
  const startedAt = parseDate(span.startedAt);
  const endedAt = parseDate(span.endedAt);
  const user = traceUserContext(span, sessionLookup);
  return {
    id: shortId(span.traceId),
    traceId: span.traceId ?? "",
    spanId: span.spanId ?? "",
    date: formatTraceDate(startedAt),
    time: formatTraceTime(startedAt),
    input: formatTraceInput(span.input),
    name: stringOrNull(span.name) ?? "-",
    spanType: normalizeSpanType(span.spanType),
    entity:
      stringOrNull(span.entityName) ??
      stringOrNull(span.rootEntityName) ??
      stringOrNull(span.entityId) ??
      stringOrNull(span.rootEntityId) ??
      "-",
    status: formatTraceStatus(span.status),
    startedAt: startedAt?.toISOString() ?? null,
    endedAt: endedAt?.toISOString() ?? null,
    durationMs: durationBetween(startedAt, endedAt),
    userId: user.userId,
    userEmail: user.userEmail,
    userLabel: user.userLabel,
    sessionId: user.sessionId,
    private: span.private === true,
  };
}

/** One span of the trace detail view (AuditTraceDetailSpan shape). */
export function normalizeSpan(span: TraceSpan, sessionLookup: Map<string, UserTraceContext>) {
  const startedAt = parseDate(span.startedAt);
  const endedAt = parseDate(span.endedAt);
  const user = traceUserContext(span, sessionLookup);
  return {
    id: shortId(span.spanId),
    traceId: span.traceId ?? "",
    spanId: span.spanId ?? "",
    parentSpanId: span.parentSpanId ?? null,
    name: stringOrFallback(span.name, "-"),
    spanType: normalizeSpanType(span.spanType),
    isEvent: span.isEvent === true,
    entity:
      stringOrNull(span.entityName) ??
      stringOrNull(span.rootEntityName) ??
      stringOrNull(span.entityId) ??
      stringOrNull(span.rootEntityId) ??
      "-",
    status: formatTraceStatus(span.status),
    startedAt: startedAt?.toISOString() ?? null,
    endedAt: endedAt?.toISOString() ?? null,
    durationMs: durationBetween(startedAt, endedAt),
    input: previewValue(span.input),
    output: previewValue(span.output),
    error: previewValue(span.error),
    attributes: previewValue(span.attributes),
    metadata: previewValue(span.metadata),
    userId: user.userId,
    userEmail: user.userEmail,
    userLabel: user.userLabel,
    sessionId: user.sessionId,
    private: span.private === true,
  };
}

/** Trace status filter; null (anything unrecognized, incl. "all") = no filter. */
export function parseTraceStatus(input: string | null): "success" | "error" | "running" | null {
  return input === "success" || input === "error" || input === "running" ? input : null;
}

function normalizeSpanType(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().toLowerCase();
  return trimmed.length > 0 ? trimmed : null;
}

function durationBetween(start: Date | null, end: Date | null): number | null {
  if (!start || !end) return null;
  return Math.max(0, end.getTime() - start.getTime());
}

function parseDate(input: string | undefined): Date | null {
  if (!input) return null;
  const date = new Date(input);
  return Number.isNaN(date.getTime()) ? null : date;
}

function shortId(input: string | undefined): string {
  return input ? input.slice(0, 8) : "-";
}

function formatTraceDate(date: Date | null): string {
  if (!date) return "-";
  return [date.getFullYear(), pad2(date.getMonth() + 1), pad2(date.getDate())].join("-");
}

function formatTraceTime(date: Date | null): string {
  if (!date) return "-";
  return [pad2(date.getHours()), pad2(date.getMinutes()), pad2(date.getSeconds())].join(":");
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function formatTraceInput(input: unknown): string {
  return traceTextPreview(input, 160) || "-";
}

/**
 * The human-readable text buried in a span payload, collapsed to one line and
 * truncated. Empty string when there is no text to show — callers pick their
 * own placeholder ("-" on screen, an empty cell in a CSV export).
 */
export function traceTextPreview(value: unknown, max: number): string {
  const text = extractInputText(value, 0);
  return text ? truncate(text.replace(/\s+/g, " ").trim(), max) : "";
}

// Keys that can hold the human-readable text of a span input. Agent-run
// spans store an AI-SDK message array whose text sits behind nested
// structures (`content: [{type:"text", text}]` for model messages,
// `parts: [{type:"text", text}]` for UI messages), so values are searched
// recursively — a string-only check leaves the Input column empty.
const INPUT_TEXT_KEYS = ["text", "content", "input", "prompt", "message", "messages", "parts"];

function extractInputText(input: unknown, depth: number): string {
  if (depth > 6) return "";
  if (typeof input === "string") return input;
  if (Array.isArray(input)) {
    // Chat message list: prefer the most recent user message so the row
    // shows what the person asked, not the system prompt or history.
    const userMessages = input.filter(isUserMessage);
    if (userMessages.length > 0) {
      return extractInputText(userMessages[userMessages.length - 1], depth + 1);
    }
    return input
      .map((item) => extractInputText(item, depth + 1))
      .filter(Boolean)
      .join(" ");
  }
  if (!input || typeof input !== "object") return "";
  const record = input as Record<string, unknown>;
  for (const key of INPUT_TEXT_KEYS) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value;
    if (value && typeof value === "object") {
      const found = extractInputText(value, depth + 1);
      if (found) return found;
    }
  }
  return "";
}

function isUserMessage(item: unknown): boolean {
  return Boolean(
    item && typeof item === "object" && (item as Record<string, unknown>).role === "user",
  );
}

function formatTraceStatus(status: string | undefined): string {
  if (status === "success") return "Success";
  if (status === "error") return "Error";
  if (status === "running") return "Running";
  return "-";
}

function previewValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return "-";
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function truncate(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

export function traceUserContext(
  span: TraceSpan,
  sessionLookup: Map<string, UserTraceContext>,
): UserTraceContext {
  const directUserId = findStringByKeys(span, ["user_id", "userId", "resource_id", "resourceId"]);
  const directEmail = findStringByKeys(span, ["user_email", "userEmail", "email"]);
  const sessionId = extractSessionId(span);
  const fromSession = sessionId ? sessionLookup.get(sessionId) : null;
  const userId = directUserId ?? fromSession?.userId ?? null;
  const userEmail = directEmail ?? fromSession?.userEmail ?? null;
  return {
    userId,
    userEmail,
    userLabel: formatTraceUser(userEmail, userId),
    sessionId: sessionId ?? fromSession?.sessionId ?? null,
  };
}

function extractSessionId(span: TraceSpan): string | null {
  // Use the same routing fields as authorization. Internal thread IDs must
  // neither poison the batch UUID lookup nor become broken chat links.
  return traceSessionIds(span).find(isTraceSessionId) ?? null;
}

function findStringByKeys(value: unknown, keys: string[], depth = 0): string | null {
  if (!value || typeof value !== "object" || depth > 4) return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findStringByKeys(item, keys, depth + 1);
      if (found) return found;
    }
    return null;
  }

  const record = value as Record<string, unknown>;
  for (const key of keys) {
    const direct = record[key];
    if (typeof direct === "string" && direct.trim()) return direct.trim();
  }
  for (const nested of Object.values(record)) {
    const found = findStringByKeys(nested, keys, depth + 1);
    if (found) return found;
  }
  return null;
}

function formatTraceUser(email: string | null, userId: string | null): string {
  if (email) return email;
  if (userId) return userId.slice(0, 8);
  return "-";
}

function stringOrFallback(value: unknown, fallback: string): string {
  return stringOrNull(value) ?? fallback;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}
