import { AtSign, Bot, Hash, MessageSquare, MessageSquareText } from "lucide-react";

import type { AuditTraceRow, AuditTraceStatusFilter, ChatConversation, ChatOrigin, InboxPriority, InboxSubview } from "@/components/shell/types";

export function formatAuditTraceUser(trace: AuditTraceRow): string {
  return stripEmailDomain(trace.userEmail ?? trace.userLabel);
}

export function stripEmailDomain(value: string | null | undefined): string {
  const trimmed = value?.trim();
  if (!trimmed || trimmed === "-") return "-";
  const at = trimmed.indexOf("@");
  return at > 0 ? trimmed.slice(0, at) : trimmed;
}

export function formatTraceDetailDate(value: string | null): string {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return `${date.getFullYear()}-${padTwo(date.getMonth() + 1)}-${padTwo(date.getDate())} ${padTwo(date.getHours())}:${padTwo(date.getMinutes())}:${padTwo(date.getSeconds())}`;
}

function padTwo(value: number): string {
  return String(value).padStart(2, "0");
}

export function formatTraceDuration(durationMs: number | null): string {
  if (durationMs === null || !Number.isFinite(durationMs) || durationMs < 0) return "-";
  if (durationMs < 1000) return `${Math.round(durationMs)}ms`;
  const seconds = durationMs / 1000;
  if (seconds < 60) return `${seconds >= 10 ? Math.round(seconds) : Number(seconds.toFixed(1))}s`;
  const minutes = Math.floor(seconds / 60);
  const restSeconds = Math.round(seconds % 60);
  if (minutes < 60) return restSeconds > 0 ? `${minutes}m ${restSeconds}s` : `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const restMinutes = minutes % 60;
  return restMinutes > 0 ? `${hours}h ${restMinutes}m` : `${hours}h`;
}

export function traceSpanTypeLabel(spanType: string | null, isEvent = false): string {
  if (isEvent) return "Event";
  switch (spanType) {
    case "agent_run":
      return "Agent";
    case "llm_generation":
      return "LLM";
    case "llm_chunk":
      return "LLM chunk";
    case "tool_call":
      return "Tool";
    case "mcp_tool_call":
      return "MCP tool";
    case "workflow_run":
      return "Workflow";
    case "workflow_step":
      return "Step";
    default:
      if (spanType?.startsWith("workflow_")) return "Workflow";
      return "Span";
  }
}

export function traceSpanTypeTone(spanType: string | null, isEvent = false): string {
  if (isEvent) return "bg-muted text-muted-foreground";
  if (spanType === "agent_run") return "bg-violet-500/15 text-violet-700 dark:text-violet-300";
  if (spanType === "llm_generation" || spanType === "llm_chunk")
    return "bg-blue-500/15 text-blue-700 dark:text-blue-300";
  if (spanType === "tool_call" || spanType === "mcp_tool_call")
    return "bg-amber-500/15 text-amber-700 dark:text-amber-300";
  if (spanType?.startsWith("workflow_"))
    return "bg-indigo-500/15 text-indigo-700 dark:text-indigo-300";
  return "bg-muted text-muted-foreground";
}

export type TraceSpanFacts = {
  model: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
};

/**
 * Pull the model name and token usage out of a span's stringified
 * `attributes` payload. The runtime nests these differently per span type
 * (e.g. `usage.inputTokens` vs `usage.promptTokens`), so search a few
 * levels deep instead of relying on one shape.
 */
export function extractTraceSpanFacts(attributes: string): TraceSpanFacts | null {
  const parsed = parseJsonString(attributes);
  if (!parsed || typeof parsed !== "object") return null;
  const model = findString(parsed, ["model", "modelId", "model_id"]);
  const inputTokens =
    findNumber(parsed, ["inputTokens", "promptTokens", "input_tokens", "prompt_tokens"]);
  const outputTokens =
    findNumber(parsed, ["outputTokens", "completionTokens", "output_tokens", "completion_tokens"]);
  const totalTokens = findNumber(parsed, ["totalTokens", "total_tokens"]);
  if (model === null && inputTokens === null && outputTokens === null && totalTokens === null) {
    return null;
  }
  return { model, inputTokens, outputTokens, totalTokens };
}

export function formatTraceTokens(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "-";
  return value.toLocaleString("en-US");
}

/**
 * Trace payloads arrive as strings; many are JSON that was stringified
 * without indentation. Re-indent those so the side panel stays readable.
 */
export function prettyTracePayload(value: string): string {
  const parsed = parseJsonString(value);
  if (parsed === undefined || typeof parsed === "string") return value;
  try {
    return JSON.stringify(parsed, null, 2);
  } catch {
    return value;
  }
}

function parseJsonString(value: string): unknown {
  const trimmed = value.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return undefined;
  try {
    return JSON.parse(trimmed);
  } catch {
    return undefined;
  }
}

function findString(value: unknown, keys: string[], depth = 0): string | null {
  if (!value || typeof value !== "object" || depth > 3) return null;
  if (Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  for (const key of keys) {
    const direct = record[key];
    if (typeof direct === "string" && direct.trim()) return direct.trim();
  }
  for (const nested of Object.values(record)) {
    const found = findString(nested, keys, depth + 1);
    if (found !== null) return found;
  }
  return null;
}

function findNumber(value: unknown, keys: string[], depth = 0): number | null {
  if (!value || typeof value !== "object" || depth > 3) return null;
  if (Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  for (const key of keys) {
    const direct = record[key];
    if (typeof direct === "number" && Number.isFinite(direct)) return direct;
  }
  for (const nested of Object.values(record)) {
    const found = findNumber(nested, keys, depth + 1);
    if (found !== null) return found;
  }
  return null;
}

export function auditStatusClass(status: string): string {
  if (status === "Success") return "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300";
  if (status === "Error") return "bg-rose-500/15 text-rose-700 dark:text-rose-300";
  if (status === "Running") return "bg-blue-500/15 text-blue-700 dark:text-blue-300";
  return "bg-muted text-muted-foreground";
}

export function approvalStatusClass(status: string): string {
  if (status === "approved") return "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300";
  if (status === "denied") return "bg-rose-500/15 text-rose-700 dark:text-rose-300";
  if (status === "expired") return "bg-muted text-muted-foreground";
  if (status === "pending") return "bg-amber-500/15 text-amber-700 dark:text-amber-300";
  return "bg-muted text-muted-foreground";
}

export function formatAuditApprovalUser(value: string): string {
  return stripEmailDomain(value);
}

export function formatAuditApprovalToolName(value: string): string {
  return value.startsWith("mastra_") ? value.slice("mastra_".length) : value;
}

export function formatAuditApprovalArgs(value: unknown): string {
  if (value === null || value === undefined || value === "") return "-";
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export function parseAuditPage(value: string | null | undefined): number {
  const page = Number.parseInt(value ?? "", 10);
  return Number.isFinite(page) && page > 0 ? page : 0;
}

export function parseAuditTraceStatus(
  value: string | null | undefined,
): AuditTraceStatusFilter {
  if (value === "success" || value === "error" || value === "running") return value;
  return "all";
}

export function parseAuditTraceParam(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

export function makeAuditTracePlaceholder(traceId: string): AuditTraceRow {
  return {
    id: traceId.slice(0, 8) || "-",
    traceId,
    spanId: "",
    date: "-",
    time: "-",
    input: "-",
    name: "-",
    spanType: null,
    entity: "-",
    status: "-",
    startedAt: null,
    endedAt: null,
    durationMs: null,
    userId: null,
    userEmail: null,
    userLabel: "-",
    sessionId: null,
  };
}

export const inboxTitleMap: Record<InboxSubview, string> = {
  overview: "Overview",
  notifications: "Notifications",
  waiting: "Waiting on you",
  mentions: "Mentions",
  shared: "Shared with you",
  unread: "Unread",
};

/**
 * Threads another member shared with the caller. Channel-mirror threads
 * (Lark etc.) also have no owner, but nobody shared them — they're
 * workspace-visible platform conversations, not "shared with me". Nor are the
 * chats an agent's owner reads under "Share chat history": the switch covers
 * them, nobody handed them over.
 */
export function isSharedWithMeConversation(conversation: ChatConversation): boolean {
  return (
    conversation.kind === "dm" &&
    conversation.isOwner === false &&
    !conversation.channelPlatform &&
    !conversation.historyReader
  );
}

export function chatOriginIcon(origin: ChatOrigin) {
  if (origin === "Slack") return Hash;
  if (origin === "Email") return AtSign;
  if (origin === "Teams") return MessageSquareText;
  return Bot;
}

export function chatOriginTone(origin: ChatOrigin) {
  if (origin === "Slack")
    return "bg-violet-500/15 text-violet-700 dark:text-violet-300";
  if (origin === "Email")
    return "bg-blue-500/15 text-blue-700 dark:text-blue-300";
  if (origin === "Teams")
    return "bg-indigo-500/15 text-indigo-700 dark:text-indigo-300";
  return "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300";
}

export function inboxPriorityTone(priority: InboxPriority) {
  if (priority === "urgent") return "bg-rose-500/15 text-rose-700 dark:text-rose-300";
  if (priority === "high") return "bg-amber-500/15 text-amber-700 dark:text-amber-300";
  return "bg-muted text-muted-foreground";
}

export function matchesInboxSubview(
  conversation: ChatConversation,
  subview: InboxSubview,
) {
  if (subview === "overview") return false;
  if (subview === "shared") return isSharedWithMeConversation(conversation);
  if (subview === "mentions") return conversation.mention;
  if (subview === "unread") return conversation.unread;
  return conversation.needsApproval;
}

export function inboxSubtitle(subview: InboxSubview) {
  if (subview === "overview") return "Requests and unread conversations that need attention";
  if (subview === "notifications") return "Agent computer invitations and account notifications";
  if (subview === "waiting") return "Actions that request approval wait here until you approve or decline them.";
  if (subview === "mentions") return "Tasks you've been mentioned on";
  if (subview === "shared") return "Conversations, agents, and Drive folders teammates have shared with you";
  return "Unread conversations across every channel";
}
