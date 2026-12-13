import type {
  Attachment as CopilotAttachment,
  Message as CopilotMessage,
} from "@copilotkit/react-core/v2";

import {
  parseAttachmentToolReferences,
  stripAttachmentToolReferences,
} from "@/lib/chat/attachment-display";
import { prettyJson } from "@/components/chat/stream-parsers";
import { isLocalEdition } from "@/lib/local-edition";

/** Copilot message content sentinel for a user-cancelled run with no assistant text. */
export const AGENT_OS_STOPPED_RUN_MARKER = "__funfo_run_stopped__";
/** Copilot message content sentinel for a queued run with no assistant text yet. */
export const AGENT_OS_QUEUED_RUN_MARKER = "__funfo_run_queued__";
/** A follow-up waiting for this chat's previous reply. */
export const AGENT_OS_QUEUED_THREAD_RUN_MARKER = "__funfo_run_queued_thread__";

export function queuedRunStatusText(content: string | null | undefined): string | undefined {
  switch (content) {
    case AGENT_OS_QUEUED_RUN_MARKER:
      return "Waiting for other work on this agent computer to finish. This reply starts as soon as there’s room.";
    case AGENT_OS_QUEUED_THREAD_RUN_MARKER:
      return "Waiting for the current reply on this chat to finish. Your message will be picked up as soon as it does.";
  }
}

export function isQueuedRunMarker(content: string): boolean {
  return queuedRunStatusText(content) !== undefined;
}

/**
 * Sentinel prefix for the system error bubble we render when `POST /api/chat`
 * fails (network blip, runtime 5xx, etc.). The full message body is
 * `${AGENT_OS_SEND_ERROR_MARKER}${JSON.stringify(AgentOsSendErrorPayload)}`. The
 * `AgentOsCopilotAssistantMessage` renderer detects this marker and replaces
 * the markdown body with a styled error card and Retry button instead of
 * dumping the raw status code at the user.
 */
export const AGENT_OS_SEND_ERROR_MARKER = "__funfo_send_error__:";

export type AgentOsSendErrorPayload = {
  /** Short, human-friendly heading shown to the user. */
  reason: string;
  /** Optional one-line technical detail (server body / network reason). */
  detail?: string;
  /** HTTP status code; 0 for transport-level failures. */
  status?: number;
  /** Whether we kept retry state for the failed send. */
  canRetry: boolean;
};

export function composeSendErrorBody(payload: AgentOsSendErrorPayload): string {
  return `${AGENT_OS_SEND_ERROR_MARKER}${JSON.stringify(payload)}`;
}

/** Legacy assistant prose emitted when an approval row already has a decision. */
const APPROVAL_STATUS_PROSE_RE = /^Approval (approved|rejected)\.\s*$/i;

export function isApprovalStatusProse(content: string | null | undefined): boolean {
  if (!content) return false;
  return APPROVAL_STATUS_PROSE_RE.test(content.trim());
}

export function parseSendErrorBody(body: string | null | undefined): AgentOsSendErrorPayload | null {
  if (!body || !body.startsWith(AGENT_OS_SEND_ERROR_MARKER)) return null;
  try {
    const raw = JSON.parse(body.slice(AGENT_OS_SEND_ERROR_MARKER.length));
    if (raw && typeof raw === "object" && typeof (raw as { reason?: unknown }).reason === "string") {
      return raw as AgentOsSendErrorPayload;
    }
  } catch {
    // Body looked like our marker but the JSON was malformed; fall through
    // to the plain-text path so the user still sees *something*.
  }
  return null;
}

/**
 * Sentinel for assistant/runtime errors (model refusals, stream errors, etc.).
 * Distinct from send-error so we don't show a misleading "Retry send" button.
 */
export const AGENT_OS_ASSISTANT_ERROR_MARKER = "__funfo_assistant_error__:";

export type AgentOsAssistantErrorPayload = {
  reason: string;
  detail?: string;
  /**
   * Optional actionable guidance rendered under the detail (dictionary key,
   * translated at render time). Set when the error's origin implies a remedy
   * the user can actually take — e.g. provider-side overload → switch the
   * agent to a different model.
   */
  hint?: string;
};

export function composeAssistantErrorBody(payload: AgentOsAssistantErrorPayload): string {
  return `${AGENT_OS_ASSISTANT_ERROR_MARKER}${JSON.stringify(payload)}`;
}

export function parseAssistantErrorBody(
  body: string | null | undefined,
): AgentOsAssistantErrorPayload | null {
  if (!body || !body.startsWith(AGENT_OS_ASSISTANT_ERROR_MARKER)) return null;
  try {
    const raw = JSON.parse(body.slice(AGENT_OS_ASSISTANT_ERROR_MARKER.length));
    if (raw && typeof raw === "object" && typeof (raw as { reason?: unknown }).reason === "string") {
      return raw as AgentOsAssistantErrorPayload;
    }
  } catch {
    // fall through
  }
  return null;
}

/**
 * Sentinel prefix that smuggles a turn's model "thinking" through the
 * CopilotKit message `content` string (which is the only channel the
 * assistant renderer reads). Format is a single marker line followed by the
 * real body: `${AGENT_OS_REASONING_MARKER}${JSON}\n${body}`. The JSON is
 * `{ text, active }`; JSON.stringify escapes newlines so the marker line is
 * always single-line and safe to split on the first `\n`. The renderer
 * (`AgentOsCopilotAssistantMessage`) strips this and shows a "Thinking…"
 * disclosure above the markdown body.
 */
export const AGENT_OS_REASONING_MARKER = "__funfo_reasoning__:";

export type ParsedReasoning = {
  text: string;
  active: boolean;
  /** Wall-clock start of the currently open thinking window (live-stream only,
   *  never serialized — duration is folded into `durationMs` on settle). */
  startedAt?: number;
  /** Total thinking time across this turn's (possibly multiple) windows. */
  durationMs?: number;
};

export function composeReasoningBody(reasoning: ParsedReasoning, body: string): string {
  const payload = JSON.stringify({
    text: reasoning.text,
    active: reasoning.active,
    durationMs: reasoning.durationMs,
  });
  return `${AGENT_OS_REASONING_MARKER}${payload}\n${body}`;
}

/** Close an open thinking window: fold its elapsed time into `durationMs`. */
export function settleReasoning(reasoning: ParsedReasoning): ParsedReasoning {
  if (!reasoning.active) return reasoning;
  const elapsed =
    reasoning.startedAt != null ? Math.max(0, Date.now() - reasoning.startedAt) : 0;
  const durationMs = (reasoning.durationMs ?? 0) + elapsed;
  return {
    text: reasoning.text,
    active: false,
    durationMs: durationMs > 0 ? durationMs : undefined,
  };
}

export function parseReasoningPrefix(
  body: string | null | undefined,
): { reasoning: ParsedReasoning | null; rest: string } {
  const value = body ?? "";
  if (!value.startsWith(AGENT_OS_REASONING_MARKER)) {
    return { reasoning: null, rest: value };
  }
  const newlineIdx = value.indexOf("\n");
  const jsonStr =
    newlineIdx === -1
      ? value.slice(AGENT_OS_REASONING_MARKER.length)
      : value.slice(AGENT_OS_REASONING_MARKER.length, newlineIdx);
  const rest = newlineIdx === -1 ? "" : value.slice(newlineIdx + 1);
  try {
    const raw = JSON.parse(jsonStr);
    if (raw && typeof raw === "object" && typeof (raw as { text?: unknown }).text === "string") {
      const r = raw as { text: string; active?: unknown; durationMs?: unknown };
      return {
        reasoning: {
          text: r.text,
          active: r.active === true,
          durationMs:
            typeof r.durationMs === "number" && r.durationMs > 0
              ? r.durationMs
              : undefined,
        },
        rest,
      };
    }
  } catch {
    // Malformed marker — treat the whole thing as plain body so we never
    // hide content behind a parsing failure.
  }
  return { reasoning: null, rest: value };
}

function mergeReasoning(
  a: ParsedReasoning | undefined,
  b: ParsedReasoning | undefined,
): ParsedReasoning | undefined {
  if (!a) return b;
  if (!b) return a;
  const text = a.text && b.text ? `${a.text}\n${b.text}` : a.text || b.text;
  const durationMs = (a.durationMs ?? 0) + (b.durationMs ?? 0);
  return {
    text,
    active: a.active || b.active,
    startedAt: a.startedAt ?? b.startedAt,
    durationMs: durationMs > 0 ? durationMs : undefined,
  };
}

/**
 * Guidance for errors the MODEL PROVIDER returned (as opposed to anything in
 * Agent OS): the one remedy the user actually has is picking a different model.
 * Seen live 2026-07-29: OpenAI's backend answered every `gpt-5.6-sol` request
 * with `server_is_overloaded` while `gpt-5.5`/`terra` worked fine — the raw
 * "Our servers are currently overloaded" text read as if *Agent OS* were down
 * and gave no way forward.
 */
const PROVIDER_ERROR_HINT =
  "This error comes from the AI model provider, not this agent computer. If it keeps happening, switch this agent to a different model in its settings and try again.";

/**
 * The agent computer has no key for the provider of the agent's model: a new
 * one whose person chose "Set up later", or a key that was removed. The card
 * for it carries a button to where a model is connected
 * (`AgentOsAssistantErrorCard`), so the reason is exported.
 */
export const MISSING_MODEL_KEY_REASON = "This agent has no model to answer with yet.";
const MISSING_MODEL_KEY_HINT = isLocalEdition()
  ? "Connect a ChatGPT plan or add an API key, then try again."
  : "Add the API key for this agent's model in Settings → Providers, then try again.";

const ASSISTANT_ERROR_PROSE: ReadonlyArray<{
  test: RegExp;
  reason: string;
  hint?: string;
  /** The raw text says nothing a person can use, so the card leaves it out. */
  noDetail?: boolean;
}> = [
  {
    // The model library's own text, which names an environment variable:
    // "Could not find API key process.env.OPENAI_API_KEY for model id …".
    test: /Could not find API key process\.env\.\w+/i,
    reason: MISSING_MODEL_KEY_REASON,
    hint: MISSING_MODEL_KEY_HINT,
    noDetail: true,
  },
  {
    test: /does not represent a valid image|supported image formats/i,
    reason: "Couldn't read that image. Try a different file.",
  },
  {
    // Provider capacity errors. Matches both the bare prose and the
    // JSON-envelope forms ("service_unavailable_error"/"server_is_overloaded"
    // from OpenAI's backend, "Overloaded" from Anthropic).
    test: /servers? (?:are|is) currently overloaded|server_is_overloaded|service_unavailable_error|overloaded_error|"Overloaded"/i,
    reason: "The model provider is overloaded right now.",
    hint: PROVIDER_ERROR_HINT,
  },
  {
    // OpenAI's generic backend failure ("… contact us through our help center
    // at help.openai.com … include the request ID …").
    test: /help\.openai\.com|"server_error"|An error occurred while processing your request/i,
    reason: "The model provider returned an error.",
    hint: PROVIDER_ERROR_HINT,
  },
  {
    test: /rate limit(?:ed| exceeded)|too many requests|quota exhausted|RESOURCE_EXHAUSTED|You exceeded your current quota/i,
    reason: "The model is busy. Try again in a moment.",
    hint: PROVIDER_ERROR_HINT,
  },
  {
    test: /(?:Gemini web research|Gemini URL context|Brave web search).*(?:failed|quota|rate limit(?:ed| exceeded))/i,
    reason: "Web research is temporarily unavailable.",
  },
  {
    test: /context length|maximum context|token limit/i,
    reason: "This conversation is too long for the model.",
  },
  {
    // Transient network / socket drops between the runtime and the model
    // provider. The undici failure surfaces as the bare word "terminated"
    // or its cause ("read ETIMEDOUT"); the rest are the common Node socket
    // error codes. These are almost always a long model turn outliving an
    // idle-connection timeout, so retrying the turn usually succeeds.
    test: /^terminated$|\b(?:read |write )?ETIMEDOUT\b|\bECONNRESET\b|\bECONNREFUSED\b|\bENETUNREACH\b|\bENOTFOUND\b|\bEAI_AGAIN\b|\bEPIPE\b|socket hang up|\bUND_ERR_(?:SOCKET|CONNECT_TIMEOUT|HEADERS_TIMEOUT|BODY_TIMEOUT)\b|fetch failed/i,
    reason: "The model took too long to respond and the connection dropped. Please try again.",
  },
  { test: /^Error:\s/m, reason: "Something went wrong" },
];

/**
 * Real provider/tool error envelopes are short, plain prose ("Rate limited",
 * "I'm sorry, the model is overloaded.", `{"error":{...}}`). They never carry
 * fenced code blocks, markdown section headers, or markdown tables. Legitimate
 * answers — especially ones that summarise API references — routinely do.
 *
 * Without this guard, a perfectly valid response that happens to *mention* a
 * trigger phrase ("Too many requests" in a Status Codes table, "Brave web
 * search" in a docs heading, a `RESOURCE_EXHAUSTED` code sample) gets matched
 * by the heuristics below and swallowed into a fake error card, hiding the
 * final answer from the user.
 */
function looksLikeStructuredAnswer(content: string): boolean {
  if (/```[\s\S]*?```/m.test(content)) return true;
  if (/^#{1,6}\s/m.test(content)) return true;
  const tableLines = content.match(/^\s*\|.*\|\s*$/gm);
  if (tableLines && tableLines.length >= 2) return true;
  return false;
}

/**
 * The card for an error's text: a plain reason (and, for the provider's own
 * errors, the switch-model hint) instead of the raw message. Only for text
 * already known to be an error (a run error, a failed tool's result, a reply
 * that is a raw error envelope) — never to decide whether an ordinary reply is
 * one. Agents quote errors in their replies, and the phrases below read the
 * same there: a freee agent writing 「Too many requests（HTTP 429）が返され」
 * about freee's own limit showed as "The model is busy" and hid the reply
 * (a customer's agent computer, 2026-11-08).
 */
export function assistantErrorPayloadFromProse(
  content: string | null | undefined,
): AgentOsAssistantErrorPayload | null {
  const trimmed = (content ?? "").trim();
  // 1,500 chars is well over the longest realistic provider error envelope
  // we've seen in production (~600 chars for a JSON-wrapped overloaded
  // response). Above that, the body is almost certainly an answer, not an
  // error — bail before we substring-match generic phrases against it.
  if (!trimmed || trimmed.length > 1_500) return null;
  if (trimmed === AGENT_OS_STOPPED_RUN_MARKER) return null;
  if (isQueuedRunMarker(trimmed)) return null;
  if (parseSendErrorBody(trimmed) || parseAssistantErrorBody(trimmed)) return null;
  if (isApprovalStatusProse(trimmed)) return null;
  if (looksLikeStructuredAnswer(trimmed)) return null;
  for (const { test, reason, hint, noDetail } of ASSISTANT_ERROR_PROSE) {
    if (test.test(trimmed)) {
      return { reason, ...(noDetail ? {} : { detail: trimmed }), ...(hint ? { hint } : {}) };
    }
  }
  return null;
}

/**
 * True when a whole reply is a provider's raw error envelope
 * (`{"type":"error","error":{…}}`, `{"error":{…}}`) and nothing else. Nobody
 * writes that as an answer, so it is the one reply text that can be read as
 * an error without the run saying so.
 */
export function isRawErrorEnvelope(content: string | null | undefined): boolean {
  const trimmed = (content ?? "").trim();
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) return false;
  let value: unknown;
  try {
    value = JSON.parse(trimmed);
  } catch {
    return false;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const { type, error } = value as { type?: unknown; error?: unknown };
  if (type === "error" || type === "response.failed") return true;
  return typeof error === "string" || (typeof error === "object" && error !== null);
}

/** Skip duplicate stream error bubbles when the tool card already shows the same failure. */
export function runtimeErrorsAreSimilar(a: string, b: string): boolean {
  const left = a.trim().toLowerCase();
  const right = b.trim().toLowerCase();
  if (!left || !right) return false;
  if (left === right) return true;
  const shorter = left.length < right.length ? left : right;
  const longer = left.length < right.length ? right : left;
  return longer.includes(shorter) && shorter.length >= 24;
}

import type {
  ChatMessage,
  ChatMessageAttachment,
  ChatToolCall,
} from "@/components/shell/types";

function toolCallStatusRank(status: ChatToolCall["status"]): number {
  if (status === "ok" || status === "err") return 2;
  return 1;
}

function shouldReplaceToolCall(
  previous: ChatToolCall,
  next: ChatToolCall,
): boolean {
  if (next.status === "err" && previous.status !== "err") return true;
  return toolCallStatusRank(next.status) > toolCallStatusRank(previous.status);
}

/**
 * Insurance against the brief race window where Mastra's auto-persist hook
 * wrote a parallel snapshot before `persistMessagesForRun` cleaned it up:
 * collapse same-`toolCallId` rows into the first occurrence (storage order),
 * promoting status to whichever copy is most advanced. After Phase 1 of the
 * single-writer cutover, this rarely fires — but keeping it here means even
 * a transient duplicate never paints the same tool card twice.
 *
 * Critically: NO timestamp sorting, NO snapshot scoring, NO parent collapsing.
 * We trust storage order. If duplicates show up because of races, fix the race
 * upstream rather than hide it here.
 */
export function dedupeConversationMessages(messages: ChatMessage[]): ChatMessage[] {
  const seenToolCallIdx = new Map<string, number>();
  // Approval cards need the same one-per-identity guarantee as tool cards:
  // hydration can paint a committed approval row while the run fold repaints
  // the same approval inside its region (their ids differ —
  // `<uuid>:approval:<tcId>` vs `<agentMsgId>_approval_<apId>`), and two
  // pending cards for one approval invites a double resolve. Keep the first
  // occurrence, but merge a decision the later copy carries so a resolved
  // replay can't regress the surviving card to "pending".
  const seenApprovalIdx = new Map<string, number>();
  const out: ChatMessage[] = [];
  for (const message of messages) {
    if (message.approval) {
      const approvalKey =
        message.approval.approvalId ??
        (message.approval.toolCallId ? `tc:${message.approval.toolCallId}` : null);
      if (approvalKey) {
        const existingIdx = seenApprovalIdx.get(approvalKey);
        if (existingIdx === undefined) {
          seenApprovalIdx.set(approvalKey, out.length);
          out.push(message);
        } else {
          const previous = out[existingIdx];
          if (message.approval.decision && !previous.approval?.decision) {
            out[existingIdx] = {
              ...previous,
              approval: { ...previous.approval!, decision: message.approval.decision },
            };
          }
        }
        continue;
      }
    }
    const toolCallId = message.toolCall?.toolCallId;
    if (!toolCallId) {
      out.push(message);
      continue;
    }
    const existingIdx = seenToolCallIdx.get(toolCallId);
    if (existingIdx === undefined) {
      seenToolCallIdx.set(toolCallId, out.length);
      out.push(message);
      continue;
    }
    const previous = out[existingIdx];
    const nextTool = message.toolCall!;
    const prevTool = previous.toolCall!;
    if (shouldReplaceToolCall(prevTool, nextTool)) {
      out[existingIdx] = { ...previous, toolCall: nextTool };
    }
  }
  return healStaleRunningToolCalls(out);
}

/**
 * Some Mastra/Copilot streams persist assistant prose as small adjacent text
 * fragments. Merge only plain adjacent agent text rows; tool/approval rows stay
 * as ordering boundaries so tool cards still appear exactly where they ran.
 */
function mergeAdjacentAgentTextMessages(messages: ChatMessage[]): ChatMessage[] {
  const out: ChatMessage[] = [];
  for (const message of messages) {
    const prev = out[out.length - 1];
    if (
      prev &&
      prev.role === "agent" &&
      message.role === "agent" &&
      !prev.toolCall &&
      !message.toolCall &&
      !prev.approval &&
      !message.approval &&
      prev.status !== "error" &&
      message.status !== "error"
    ) {
      const prevBody = prev.body ?? "";
      const nextBody = message.body ?? "";
      const mergedBody = joinAssistantFragments(prevBody, nextBody);
      out[out.length - 1] = {
        ...prev,
        body: mergedBody,
        reasoning: mergeReasoning(prev.reasoning, message.reasoning),
        status:
          prev.status === "streaming" || message.status === "streaming"
            ? "streaming"
            : message.status ?? prev.status,
        runId: message.runId ?? prev.runId,
      };
      continue;
    }
    out.push(message);
  }
  return out;
}

function joinAssistantFragments(left: string, right: string): string {
  if (!left) return right;
  if (!right) return left;
  const needsSpace =
    !/\s$/.test(left) &&
    !/^[\s.,;:!?)}\]、。！？]/.test(right);
  return `${left}${needsSpace ? " " : ""}${right}`;
}

/**
 * Tool rows can stay `running` when the stream ends without a `result` frame
 * (or hydration only has an incremental `state: "call"` snapshot). CopilotKit
 * keeps the card in 稼働中 until a matching `role: "tool"` message exists.
 * If the turn clearly moved on, mark those rows complete for display.
 *
 * Exception: tools gated by an approval row stay `running` on purpose — the
 * tool can't progress until the user (or auto-resolver) decides. Healing
 * those would make `approvalDecisionFromLinkedTool` infer an "approve"
 * decision from the linked tool's status, marking the pending card as
 * 承認処理済み. Defense-in-depth alongside the server-side check.
 */
export function healStaleRunningToolCalls(messages: ChatMessage[]): ChatMessage[] {
  const approvalGatedToolCallIds = new Set<string>();
  let hasRunningTool = false;
  for (const message of messages) {
    const toolCallId = message.approval?.toolCallId;
    if (toolCallId) approvalGatedToolCallIds.add(toolCallId);
    if (message.toolCall?.status === "running") hasRunningTool = true;
  }
  // Nothing to heal is the common case (a fully committed transcript). Bail
  // before any per-row work — this runs on every render.
  if (!hasRunningTool) return messages;

  return messages.map((message, index) => {
    const tool = message.toolCall;
    if (!tool || tool.status !== "running") return message;
    if (approvalGatedToolCallIds.has(tool.toolCallId)) return message;
    // One allocation-free scan of the suffix per running row (there is
    // almost always exactly one). Any streaming row after it vetoes the
    // heal; otherwise it heals once the turn visibly moved on.
    let progressed = false;
    for (let i = index + 1; i < messages.length; i += 1) {
      const later = messages[i];
      if (later.status === "streaming") return message;
      if (progressed) continue;
      const laterTool = later.toolCall;
      progressed =
        (later.role === "agent" &&
          (later.body ?? "").trim().length > 0) ||
        laterTool?.status === "ok" ||
        laterTool?.status === "err";
    }
    if (!progressed) return message;
    return healedToolRow(message, tool);
  });
}

/**
 * Healing is recomputed from the source transcript on every render, so a naive
 * spread would mint a fresh `toolCall` object each time — defeating the
 * identity-keyed serialization cache in `toCopilotMessages`. Memoize the
 * healed row against the message it came from: the healed shape depends only
 * on that message, and a row that qualifies once keeps qualifying (the suffix
 * predicates are monotonic as the turn advances).
 */
const healedToolRows = new WeakMap<ChatMessage, ChatMessage>();

function healedToolRow(message: ChatMessage, tool: ChatToolCall): ChatMessage {
  const cached = healedToolRows.get(message);
  if (cached) return cached;
  const healed: ChatMessage = {
    ...message,
    toolCall: {
      ...tool,
      status: "ok",
      output: tool.output ?? null,
    },
  };
  healedToolRows.set(message, healed);
  return healed;
}

/**
 * Format `Date.now()` as a `HH:MM` time string the chat bubbles
 * already use. Pulled out to avoid recomputing the formatter object
 * on every render path.
 */
export function nowTime(): string {
  return new Date().toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * Pull our `ChatMessageAttachment` shape back out of CopilotKit's
 * `Attachment` queue. We stash the metadata at upload time inside
 * `Attachment.metadata`; this just runtime-validates it so a malformed
 * payload doesn't sneak into the conversation state. Returns null when
 * the attachment didn't carry the expected drive metadata (e.g. a
 * future modality or third-party uploader).
 */
export function copilotAttachmentToChatAttachment(
  attachment: CopilotAttachment,
): ChatMessageAttachment | null {
  const meta = attachment.metadata;
  if (!meta || typeof meta !== "object") return null;
  const record = meta as Record<string, unknown>;
  const driveObjectId = record.driveObjectId;
  const filename = record.filename ?? attachment.filename;
  const mimeType = record.mimeType
    ?? (attachment.source.type === "url" || attachment.source.type === "data"
      ? attachment.source.mimeType
      : undefined);
  if (typeof driveObjectId !== "string" || driveObjectId.length === 0) {
    return null;
  }
  return {
    driveObjectId,
    filename: typeof filename === "string" && filename.length > 0
      ? filename
      : "(untitled)",
    mimeType: typeof mimeType === "string" && mimeType.length > 0
      ? mimeType
      : "application/octet-stream",
    sizeBytes: typeof record.sizeBytes === "number"
      ? record.sizeBytes
      : attachment.size ?? null,
    downloadUrl: typeof record.downloadUrl === "string"
      ? record.downloadUrl
      : attachment.source.type === "url"
        ? attachment.source.value
        : undefined,
  };
}

/**
 * Map a stored `ChatMessageAttachment` to the modality CopilotKit's
 * inline renderer understands. The renderer accepts five modalities;
 * fall back to "document" so the chip still renders even when we
 * haven't seen the mime type before.
 */
export function attachmentModalityFromMime(
  mime: string,
): "image" | "audio" | "video" | "document" {
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("audio/")) return "audio";
  if (mime.startsWith("video/")) return "video";
  return "document";
}

type CopilotUserContentPart =
  | { type: "text"; text: string }
  | {
      type: "image" | "audio" | "video" | "document";
      source: { type: "url"; value: string; mimeType?: string };
      metadata?: Record<string, unknown>;
    };

type ParsedAttachmentFooter = {
  body: string;
  attachments: ChatMessageAttachment[];
};

function parseAttachmentFooter(body: string): ParsedAttachmentFooter {
  const marker = "\n\nAttached files:\n";
  const markerIndex = body.indexOf(marker);
  if (markerIndex === -1) {
    return {
      body: stripGeneratedAttachmentContent(body),
      attachments: attachmentsFromGeneratedContent(body),
    };
  }

  const textBody = body.slice(0, markerIndex).trimEnd();
  const footer = body.slice(markerIndex + marker.length);
  const lines = footer.split(/\r?\n/);
  const attachments: ChatMessageAttachment[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const itemMatch = lines[i].match(/^- (.+) \(([^,()]+)(?:, ([^)]+))?\)$/);
    const url = lines[i + 1]?.trim();
    if (!itemMatch || !url || !/^https?:\/\//.test(url)) continue;
    attachments.push({
      driveObjectId: "",
      filename: itemMatch[1],
      mimeType: itemMatch[2] || "application/octet-stream",
      sizeBytes: null,
      downloadUrl: url,
    });
    i += 1;
  }

  if (attachments.length === 0) {
    return { body, attachments: [] };
  }
  return {
    body: stripGeneratedAttachmentContent(textBody),
    attachments: [
      ...attachments,
      ...attachmentsFromGeneratedContent(textBody),
    ],
  };
}

// Generated attachment blocks (built by `composeUpstreamContent`) are always
// appended AFTER the user's prose, in one of three shapes, each opening with an
// "Attached file: NAME (MIME)" header:
//   1. inlined text-like file: `… (MIME)\n\n```\n<content>\n````
//   2. binary/PDF reference:   `… (MIME)\ndrive_object_id: …`
//   3. signed-URL reference:   `… (MIME)\nDownload URL (valid for ~1h): …`
// Shape 1's <content> can contain its own ``` fences (markdown, code, logs, …),
// so matching the closing fence with a non-greedy `[\s\S]*?```` stops at the
// file's FIRST internal fence and leaks the rest into the bubble. Because every
// generated block lives at the tail, the robust strip is to cut from the first
// generated header to the end of the string rather than try to balance fences.
const GENERATED_ATTACHMENT_HEADER =
  /\n*Attached file: [^\n]+ \([^)]*\)\n(?:\n```|drive_object_id:|Download URL \(valid for ~1h\):)/;

function stripGeneratedAttachmentContent(body: string): string {
  const match = body.match(GENERATED_ATTACHMENT_HEADER);
  const prose = match?.index !== undefined ? body.slice(0, match.index) : body;
  return stripAttachmentToolReferences(prose).trimEnd();
}

function attachmentsFromGeneratedContent(body: string): ChatMessageAttachment[] {
  const out: ChatMessageAttachment[] = [];
  for (const ref of parseAttachmentToolReferences(body)) {
    out.push({
      driveObjectId: ref.driveObjectId,
      filename: ref.filename,
      mimeType: ref.mimeType,
      sizeBytes: ref.sizeBytes,
    });
  }
  const inlineRe = /Attached file: ([^\n]+) \(([^,\n)]+)(?:, ([0-9]+) bytes)?\)\n\n```/g;
  for (const match of body.matchAll(inlineRe)) {
    out.push({
      driveObjectId: "",
      filename: match[1] ?? "file",
      mimeType: match[2] ?? "application/octet-stream",
      sizeBytes: match[3] ? Number.parseInt(match[3], 10) : null,
    });
  }

  const urlRe =
    /Attached file: ([^\n]+) \(([^,\n)]+)(?:, ([0-9]+) bytes)?\)\nDownload URL \(valid for ~1h\): (https?:\/\/\S+)/g;
  for (const match of body.matchAll(urlRe)) {
    out.push({
      driveObjectId: "",
      filename: match[1] ?? "file",
      mimeType: match[2] ?? "application/octet-stream",
      sizeBytes: match[3] ? Number.parseInt(match[3], 10) : null,
      downloadUrl: match[4],
    });
  }
  return out;
}

function chatMessageToUserContentParts(
  body: string,
  attachments: ChatMessageAttachment[],
): CopilotUserContentPart[] {
  const parts: CopilotUserContentPart[] = [];
  for (const att of attachments) {
    if (!att.downloadUrl) continue;
    parts.push({
      type: attachmentModalityFromMime(att.mimeType),
      source: {
        type: "url",
        value: att.downloadUrl,
        mimeType: att.mimeType,
      },
      metadata: att,
    });
  }
  const trimmedBody = body.trim();
  if (trimmedBody.length > 0) {
    parts.push({ type: "text", text: trimmedBody });
  }
  return parts;
}

type CopilotTranscriptMessage = {
  id: string;
  role?: string;
  content?: unknown;
  toolCalls?: unknown[];
};

type SenderAttribution = {
  senderUserId?: string | null;
  senderLabel?: string | null;
  senderAvatarUrl?: string | null;
  senderIsOwner?: boolean | null;
  runDurationMs?: number | null;
  createdAt?: string | null;
};

/**
 * Mastra persists each mid-turn prose chunk as its own assistant text part
 * (`<runId>:text:0`, `:text:1`, …). Hydration turns those into separate
 * CopilotKit assistant bubbles, which would each get a copy toolbar. Only the
 * last prose bubble in a user→assistant turn should offer copy — earlier
 * chunks are progress notes between tool calls.
 */
/** When a chat bubble (a reply or a person's message) was written, if `toCopilotMessages` knew it. */
export function messageCreatedAt(message: unknown): string | null {
  const value = (message as { createdAt?: unknown } | null)?.createdAt;
  return typeof value === "string" && value.length > 0 ? value : null;
}

/**
 * True while `message` belongs to the turn that is still running — no user
 * message follows it yet. The reply footer waits for the turn to end, so a
 * prose bubble that is "last" only until the next tool call never flashes a
 * copy button.
 */
export function assistantMessageInLiveTurn(
  message: CopilotTranscriptMessage,
  messages: CopilotTranscriptMessage[] | undefined,
  isRunning: boolean | undefined,
): boolean {
  if (!isRunning) return false;
  if (!messages?.length) return true;
  const idx = messages.findIndex((entry) => entry.id === message.id);
  if (idx < 0) return true;
  for (let i = idx + 1; i < messages.length; i += 1) {
    if (messages[i].role === "user") return false;
  }
  return true;
}

/** A live prose tail owns the working cue in the same space its footer uses
 * when it finishes. Tools, reasoning-only steps and notices use the list cue. */
export function assistantMessageShowsWorkingCursor(
  message: CopilotTranscriptMessage,
  messages: CopilotTranscriptMessage[] | undefined,
  isRunning: boolean | undefined,
): boolean {
  if (!isRunning || message.role !== "assistant") return false;
  if (messages?.length && messages[messages.length - 1].id !== message.id) return false;
  const { rest: content } = parseReasoningPrefix(
    typeof message.content === "string" ? message.content : "",
  );
  return assistantMessageShowsCopyToolbar({ ...message, content }, messages) &&
    !isApprovalStatusProse(content);
}

export function assistantMessageShowsCopyToolbar(
  message: CopilotTranscriptMessage,
  messages?: CopilotTranscriptMessage[],
): boolean {
  const content =
    typeof message.content === "string" ? message.content.trim() : "";
  const hasToolCalls =
    Array.isArray(message.toolCalls) && message.toolCalls.length > 0;
  if (!content) return false;
  if (hasToolCalls) return false;
  if (content === AGENT_OS_STOPPED_RUN_MARKER) return false;
  if (isQueuedRunMarker(content)) return false;
  if (content.startsWith(AGENT_OS_SEND_ERROR_MARKER)) return false;
  if (content.startsWith(AGENT_OS_ASSISTANT_ERROR_MARKER)) return false;
  if (parseAssistantErrorBody(content)) return false;
  if (!messages?.length) return true;

  const idx = messages.findIndex((entry) => entry.id === message.id);
  if (idx < 0) return true;

  for (let i = idx + 1; i < messages.length; i += 1) {
    const later = messages[i];
    if (later.role === "user") break;
    if (later.role !== "assistant") continue;
    const laterHasTools =
      Array.isArray(later.toolCalls) && later.toolCalls.length > 0;
    if (laterHasTools) continue;
    const laterContent =
      typeof later.content === "string" ? later.content.trim() : "";
    if (!laterContent) continue;
    if (laterContent === AGENT_OS_STOPPED_RUN_MARKER) continue;
    if (isQueuedRunMarker(laterContent)) continue;
    if (laterContent.startsWith(AGENT_OS_SEND_ERROR_MARKER)) continue;
    if (laterContent.startsWith(AGENT_OS_ASSISTANT_ERROR_MARKER)) continue;
    if (parseAssistantErrorBody(laterContent)) continue;
    return false;
  }
  return true;
}

/**
 * True when this prose bubble is the text the agent wrote directly before
 * calling `ask_user` — the question's substance (option rationale, data
 * tables, the calculation being confirmed), not running commentary. The
 * assistant renderer keeps the normal answer styling for this context so
 * it reads with the card below, rather than as a dimmed progress note.
 *
 * "Directly before" is strict: scanning forward, the first tool-carrying
 * assistant shell must include an `ask_user` call. Another tool or another
 * prose chunk in between means this text was commentary for that step and
 * keeps the clamp.
 */
export function assistantProseIntroducesAskUser(
  message: CopilotTranscriptMessage,
  messages?: CopilotTranscriptMessage[],
): boolean {
  if (!messages?.length) return false;
  const idx = messages.findIndex((entry) => entry.id === message.id);
  if (idx < 0) return false;
  for (let i = idx + 1; i < messages.length; i += 1) {
    const later = messages[i];
    if (later.role === "user") return false;
    if (later.role !== "assistant") continue; // tool result rows
    if (Array.isArray(later.toolCalls) && later.toolCalls.length > 0) {
      return later.toolCalls.some((call) => toolCallName(call) === "ask_user");
    }
    if (messageHasVisibleContent(later.content)) return false;
  }
  return false;
}

function toolCallName(call: unknown): string | null {
  if (!call || typeof call !== "object") return null;
  const fn = (call as { function?: unknown }).function;
  if (!fn || typeof fn !== "object") return null;
  const name = (fn as { name?: unknown }).name;
  return typeof name === "string" ? name : null;
}

/**
 * The `toolCallId` of the newest activity in the transcript, or `null` when the
 * newest thing is prose — a progress note, the final answer, a reasoning-only
 * step, or a user message.
 *
 * Tool cards use this to tell "this just happened" from "the agent has already
 * moved on". A failed call auto-expands so the error is readable the moment it
 * lands, then folds back into the same compact row every other settled call
 * gets as soon as anything comes after it (the retry, the next tool call, the
 * explanation) — otherwise a retry chain leaves a wall of open error cards.
 *
 * Two shapes are skipped while scanning back: `role: "tool"` rows are the
 * RESULT of the call right before them rather than new activity, and every
 * tool call rides on an assistant shell whose content is empty.
 */
export function latestActivityToolCallId(
  messages: CopilotTranscriptMessage[],
): string | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i];
    if (!message || message.role === "tool") continue;
    const toolCallId = lastToolCallId(message.toolCalls);
    if (toolCallId) return toolCallId;
    if (messageHasVisibleContent(message.content)) return null;
  }
  return null;
}

function lastToolCallId(toolCalls: unknown[] | undefined): string | null {
  if (!Array.isArray(toolCalls)) return null;
  for (let i = toolCalls.length - 1; i >= 0; i -= 1) {
    const call = toolCalls[i];
    if (call && typeof call === "object" && "id" in call) {
      const id = (call as { id?: unknown }).id;
      if (typeof id === "string" && id) return id;
    }
  }
  return null;
}

function messageHasVisibleContent(content: unknown): boolean {
  if (typeof content === "string") return content.trim().length > 0;
  // User messages with attachments carry a content-parts array.
  if (Array.isArray(content)) return content.length > 0;
  return false;
}

export function driveAttachmentToCopilotAttachment(
  attachment: ChatMessageAttachment,
): CopilotAttachment {
  return {
    id: `drive:${attachment.driveObjectId}`,
    type: attachmentModalityFromMime(attachment.mimeType),
    source: {
      type: "url",
      value: attachment.downloadUrl ?? "",
      mimeType: attachment.mimeType,
    },
    filename: attachment.filename,
    size: attachment.sizeBytes ?? undefined,
    status: "ready",
    metadata: attachment,
  } as CopilotAttachment;
}

function approvalDecisionFromLinkedTool(
  approval: NonNullable<ChatMessage["approval"]>,
  toolByCallId: Map<string, ChatToolCall>,
): NonNullable<ChatMessage["approval"]>["decision"] | undefined {
  if (approval?.decision) return approval.decision;
  const toolCallId = approval?.toolCallId;
  if (!toolCallId) return undefined;
  const linked = toolByCallId.get(toolCallId);
  if (!linked) return undefined;
  // Require a real terminal signal on the linked tool. A bare `status: "ok"`
  // with no output and no error can come from heal-on-stall (a synthetic
  // transition we apply when the turn moved on without a `result` frame),
  // which we MUST NOT propagate as an approve/reject decision — that would
  // mark a still-pending approval card as 承認処理済み.
  if (linked.status === "ok" && linked.output != null) return "approve";
  if (linked.status === "err" && (linked.error || linked.output != null)) {
    return "reject";
  }
  return undefined;
}

/**
 * `toCopilotMessages` re-runs over the WHOLE transcript on every commit, and a
 * tool row's payloads are the expensive part: a run with big file reads or
 * command output re-serializes megabytes per streamed delta. Both strings are
 * a pure function of the `ChatToolCall` object, and the upsert path only mints
 * a new one for the row it actually changed — so caching on object identity
 * turns a full re-serialization into work proportional to what moved.
 */
const toolArgumentsJsonCache = new WeakMap<ChatToolCall, string>();
const toolOutputTextCache = new WeakMap<ChatToolCall, string>();

function toolArgumentsJson(tool: ChatToolCall): string {
  const cached = toolArgumentsJsonCache.get(tool);
  if (cached !== undefined) return cached;
  let json: string;
  try {
    json = JSON.stringify(tool.input ?? {}) ?? "{}";
  } catch {
    // Circular or otherwise unserializable tool input: the card still needs a
    // parseable arguments string, so fall back to an empty object.
    json = "{}";
  }
  toolArgumentsJsonCache.set(tool, json);
  return json;
}

function toolOutputText(tool: ChatToolCall): string {
  const cached = toolOutputTextCache.get(tool);
  if (cached !== undefined) return cached;
  const text = prettyJson(tool.output ?? {});
  toolOutputTextCache.set(tool, text);
  return text;
}

export function toCopilotMessages(
  messages: ChatMessage[],
  input: {
    showApprovalCard: boolean;
    approvalId?: string;
    lastSystemIdx: number;
  },
): CopilotMessage[] {
  // Storage order from Mastra is the source of truth. Only dedupe duplicate
  // tool cards (Phase 1 invariant) and heal stale `running` rows.
  const ordered = mergeAdjacentAgentTextMessages(
    healStaleRunningToolCalls(dedupeConversationMessages(messages)),
  );
  const toolByCallId = new Map<string, ChatToolCall>();
  for (const message of ordered) {
    const toolCallId = message.toolCall?.toolCallId;
    if (!toolCallId) continue;
    toolByCallId.set(toolCallId, message.toolCall!);
  }

  const copilotMessages: CopilotMessage[] = [];
  let lastFailedToolError: string | null = null;
  for (const [idx, message] of ordered.entries()) {
    if (message.toolCall) {
      const tool = message.toolCall;
      lastFailedToolError = tool.status === "err" && tool.error ? tool.error : null;
      copilotMessages.push({
        id: `${message.id}:assistant`,
        role: "assistant",
        content: "",
        toolCalls: [
          {
            id: tool.toolCallId,
            type: "function",
            function: {
              name: tool.name,
              arguments: toolArgumentsJson(tool),
            },
          },
        ],
      });
      if (
        tool.status === "ok" ||
        tool.status === "err" ||
        tool.output !== undefined ||
        tool.error
      ) {
        copilotMessages.push({
          id: `${message.id}:tool`,
          role: "tool",
          toolCallId: tool.toolCallId,
          content: tool.error ?? toolOutputText(tool),
          error: tool.error,
        });
      }
      continue;
    }

    if (message.approval || (input.showApprovalCard && idx === input.lastSystemIdx)) {
      const approval = message.approval;
      const toolCallId = approval?.toolCallId ?? input.approvalId ?? message.id;
      const approvalId = approval?.approvalId ?? input.approvalId;
      const decision = approval
        ? approvalDecisionFromLinkedTool(approval, toolByCallId)
        : undefined;
      copilotMessages.push({
        id: `${message.id}:approval`,
        role: "assistant",
        // Status lives on `CopilotApprovalToolCard` (localized badges). Prose
        // like "Approval approved." duplicated the card and leaked English.
        content: "",
        toolCalls: [
          {
            id: toolCallId,
            type: "function",
            function: {
              name: "mastra_approval",
              arguments: JSON.stringify({
                approvalId,
                runId: approval?.runId,
                toolCallId,
                toolName: approval?.name ?? "approval",
                args: approval?.input ?? message.body,
                decision,
              }),
            },
          },
        ],
      });
      continue;
    }

    if (message.role === "human") {
      const parsed = parseAttachmentFooter(message.body ?? "");
      const attachments = [
        ...(message.attachments ?? []),
        ...parsed.attachments,
      ];
      const parts = chatMessageToUserContentParts(parsed.body, attachments);
      if (attachments.length > 0) {
        // Keep attachment metadata alongside the text. The user renderer
        // places documents inline and retains image/audio/video previews.
        copilotMessages.push({
          id: message.id,
          role: "user",
          content: parts.length > 0 ? parts : parsed.body.trim(),
          senderUserId: message.senderUserId ?? null,
          senderLabel: message.senderLabel ?? null,
          senderAvatarUrl: message.senderAvatarUrl ?? null,
          senderIsOwner: message.senderIsOwner ?? null,
          runDurationMs: message.runDurationMs ?? null,
          // Read by the hover time under the message (`messageCreatedAt`).
          createdAt: message.createdAt ?? null,
        } as CopilotMessage & SenderAttribution);
        continue;
      }
      copilotMessages.push({
        id: message.id,
        role: "user",
        content: parsed.body,
        senderUserId: message.senderUserId ?? null,
        senderLabel: message.senderLabel ?? null,
        senderAvatarUrl: message.senderAvatarUrl ?? null,
        senderIsOwner: message.senderIsOwner ?? null,
        runDurationMs: message.runDurationMs ?? null,
        createdAt: message.createdAt ?? null,
      } as CopilotMessage & SenderAttribution);
      continue;
    }

    if (message.status === "cancelled") {
      const body = (message.body ?? "").trim();
      const isEmptyStop = body.length === 0 || body === "Stopped.";
      copilotMessages.push({
        id: message.id,
        role: "assistant",
        content: isEmptyStop ? AGENT_OS_STOPPED_RUN_MARKER : body,
      });
      continue;
    }

    const body = message.body ?? "";
    if (
      lastFailedToolError &&
      message.status === "error" &&
      runtimeErrorsAreSimilar(lastFailedToolError, body)
    ) {
      continue;
    }
    lastFailedToolError = null;
    let content = body;
    if (
      !body.startsWith(AGENT_OS_SEND_ERROR_MARKER) &&
      !body.startsWith(AGENT_OS_ASSISTANT_ERROR_MARKER)
    ) {
      // An error card only when the run said this turn failed (`status:
      // "error"`: run-fold sets it live, and a reloaded turn whose stored
      // parts carry an error comes back with it), or when the whole reply is
      // a raw error envelope. Never because a reply mentions an error — see
      // assistantErrorPayloadFromProse. Channels follow the same rule: only
      // a run's own "❌ Error:" post is rewritten (channel-error-copy.ts).
      if (message.status === "error" || isRawErrorEnvelope(body)) {
        content = composeAssistantErrorBody(
          assistantErrorPayloadFromProse(body) ?? {
            reason: "Something went wrong",
            detail: body.trim() || undefined,
          },
        );
      } else if (message.role === "system") {
        content = `System: ${body}`;
      }
    }
    // Smuggle this turn's reasoning through the content string so the
    // assistant renderer can show a "Thinking…" disclosure. Never wrap an
    // error/send-error envelope (those are detected via startsWith).
    const reasoning = message.reasoning;
    const hasReasoning =
      reasoning != null && (reasoning.active || reasoning.text.length > 0);
    if (
      hasReasoning &&
      !content.startsWith(AGENT_OS_SEND_ERROR_MARKER) &&
      !content.startsWith(AGENT_OS_ASSISTANT_ERROR_MARKER)
    ) {
      content = composeReasoningBody(reasoning!, content);
    }
    copilotMessages.push({
      id: message.id,
      role: "assistant",
      content,
      // Read by the reply footer's hover time (`messageCreatedAt`).
      createdAt: message.createdAt ?? null,
    } as CopilotMessage & { createdAt: string | null });
  }
  return copilotMessages;
}

/**
 * Error reasons a second try can't fix: the same file stays unreadable, the
 * same conversation stays too long. Every other run failure (a busy or
 * overloaded model, a provider error, a dropped connection, an unknown
 * failure) gets the card's retry button.
 */
const NOT_RETRYABLE_REASONS = new Set([
  "Couldn't read that image. Try a different file.",
  "This conversation is too long for the model.",
]);

export function assistantErrorIsRetryable(payload: AgentOsAssistantErrorPayload): boolean {
  return !NOT_RETRYABLE_REASONS.has(payload.reason);
}

/**
 * What the retry button on a failed turn's error card sends. `retry` sends
 * the person's message again (its text and the files that can be re-sent),
 * for a turn that failed before it did anything. `continue` sends a short
 * "continue from where you stopped" message instead, for a turn whose tools
 * already ran: sending the request again could repeat that work (a freee
 * agent had registered 82 entries before its model failed).
 */
export type RunRetryPlan =
  | { kind: "retry"; content: string; attachments: ChatMessageAttachment[] }
  | { kind: "continue" };

/**
 * The retry plan for the error row `errorMessageId` in `messages`, or null
 * when its card shows no button: the row isn't a run failure (a failed send
 * has its own Retry send), a retry can't fix the error, or the turn isn't
 * the latest one.
 */
export function runRetryPlan(messages: ChatMessage[], errorMessageId: string): RunRetryPlan | null {
  const index = messages.findIndex((message) => message.id === errorMessageId);
  const failed = messages[index];
  if (!failed || failed.status !== "error" || failed.role === "human") return null;
  const body = failed.body ?? "";
  if (body.startsWith(AGENT_OS_SEND_ERROR_MARKER)) return null;
  const payload = parseAssistantErrorBody(body) ?? assistantErrorPayloadFromProse(body) ?? {
    reason: "Something went wrong",
  };
  if (!assistantErrorIsRetryable(payload)) return null;
  if (messages.slice(index + 1).some((message) => message.role === "human")) return null;
  let start = index - 1;
  while (start >= 0 && messages[start].role !== "human") start -= 1;
  if (start < 0) return null;
  if (messages.slice(start + 1, index).some((message) => message.toolCall)) return { kind: "continue" };
  // The nearest user row joined a reply already running (a steer): the turn
  // began with an earlier message, and sending only this one again would drop
  // what was asked first. Continue, with the whole turn in the agent's view.
  if (messages[start].steerId) return { kind: "continue" };
  const sent = messages[start];
  const parsed = parseAttachmentFooter(sent.body ?? "");
  const attachments = [...(sent.attachments ?? []), ...parsed.attachments].filter(
    (attachment) => attachment.driveObjectId.length > 0,
  );
  const content = parsed.body.trim();
  if (!content && attachments.length === 0) return { kind: "continue" };
  return { kind: "retry", content, attachments };
}
