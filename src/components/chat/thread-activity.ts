import { claudeCompletionFromMessage, isClaudeActivityId, isCodingCli, type ClaudeRunCompletion, type CodingCli } from "@/lib/chat/claude-activity-completion";
import type { Message } from "@copilotkit/react-core/v2";
import { commandLiveSteps, commandWentToBackground } from "@/lib/chat/coding-live-steps";
import { questionFromToolArgs, questionIdFromToolOutput } from "@/components/chat/ask-user-questions";
import { subagentCardCalls } from "@/lib/chat/subagent-cards";
import { BROWSER_FILL_SECRET_TOOL, siteApprovalFromToolOutput } from "@/lib/connections/browser-site-allow";

import {
  AGENT_OS_STOPPED_RUN_MARKER,
  isQueuedRunMarker,
  parseAssistantErrorBody,
  parseReasoningPrefix,
  parseSendErrorBody,
} from "@/components/chat/message-transforms";

// These tools deliver something to the reader or ask them to act. Keep both
// the card and its introductory prose outside the activity disclosure.
const VISIBLE_TOOL_RESULTS = new Set([
  "ask_user", "tiktok_post", "mastra_approval", "show_qr", "reply_buttons", "show_html", "present_visual",
  "browser_request_signin", "browser_request_takeover", "request_connection",
  "request_channel", "talent_offer", "gpt_image_generate", "video_generate", "video_edit",
  "video_merge_audio", "video_subtitle", "browser_record_video",
]);

/** A coding CLI run this turn started and the chat shows live (Claude Code or Codex). */
type ClaudeRunActivity = { id: string; cli?: CodingCli; completion?: ClaudeRunCompletion };

/** The live run a tool call's result names: `background_follow_up`'s answer, or a command's line. */
function runActivityOf(tool: string, output: string): ClaudeRunActivity | null {
  if (tool === "background_follow_up") {
    try {
      const result = JSON.parse(output);
      if ((result?.status === "watching" || result?.status === "already_watching") && isClaudeActivityId(result.activityId)) {
        return { id: result.activityId, ...(isCodingCli(result.activityCli) && { cli: result.activityCli }) };
      }
    } catch { /* The tool's streaming output can be incomplete. */ }
    return null;
  }
  // A Claude Code or Codex run the agent computer moved to the background (0.348.0).
  return tool.endsWith("execute_command") ? commandLiveSteps(output) : null;
}

/** Browser tools that put nothing on the agent's page: a card in the chat, or the end of browsing. */
const NOT_BROWSING = new Set(["browser_request_signin", "browser_request_takeover", "browser_close"]);

/**
 * The reply the agent is using its browser in, right now: the id of the
 * running turn's first message once one of its tool calls is a browser tool,
 * else null. One id for the whole turn, so whatever shows the browser to the
 * person does it once and then leaves their choice of tab alone.
 */
export function browsingTurnId(messages: Message[], isRunning: boolean): string | null {
  if (!isRunning) return null;
  let start = 0;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index]!.role === "user") {
      start = index;
      break;
    }
  }
  const turn = messages.slice(start);
  const browsing = turn.some(
    (message) =>
      message.role === "assistant" &&
      message.toolCalls?.some((call) => call.function.name.startsWith("browser_") && !NOT_BROWSING.has(call.function.name)),
  );
  return browsing ? (turn[0]?.id ?? null) : null;
}

/**
 * The agent asked for the person's hands in its browser
 * (`browser_request_takeover`: a code sent to their phone, a CAPTCHA) in the
 * reply running now: that call's id, else null. Where the Browser tab is
 * beside the chat it comes to the front for it, once per ask, even when the
 * person went back to Files earlier in the reply: this time the agent needs
 * them there. There is no card then (browser-takeover-card.tsx).
 */
export function takeoverRequestId(messages: Message[], isRunning: boolean): string | null {
  if (!isRunning) return null;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]!;
    if (message.role === "user") return null;
    if (message.role !== "assistant") continue;
    const calls = message.toolCalls ?? [];
    for (let call = calls.length - 1; call >= 0; call -= 1) {
      if (calls[call]!.function.name === "browser_request_takeover") return calls[call]!.id;
    }
  }
  return null;
}

export type ThreadActivityTurn = {
  id: string;
  messageIds: Set<string>;
  activityIds: Set<string>;
  claudeActivities: ClaudeRunActivity[];
  /**
   * Where the card of a run that ended within the turn goes: activity id → the
   * assistant message whose tool call started it. The card sits right after
   * that step, above the answer that reports the run. A run still going on in
   * the background has no entry: its card stays at the end of the turn, under
   * the agent's "it's running" message, while its steps keep coming in.
   */
  claudeActivityAfter: Map<string, string>;
  completionInActivity: boolean;
  toolCount: number;
  /** How long the turn took, when its user message knows (see `runDurationMs`). */
  durationMs: number | null;
  isRunning: boolean;
};

function turnDurationMs(message: Message): number | null {
  if (message.role !== "user") return null;
  const value = (message as Message & { runDurationMs?: number | null }).runDurationMs;
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

/**
 * Where each coding run's card goes among a turn's rendered rows: after the
 * last row of the message whose tool call started the run. CopilotKit can draw
 * up to three rows for one message (its custom slots before and after the
 * message itself), so matching every row drew the card three times. A run whose
 * message has no row goes at the end of the turn.
 */
export function placeCodingCards(
  rowMessageIds: readonly (string | undefined)[],
  turn: Pick<ThreadActivityTurn, "claudeActivities" | "claudeActivityAfter">,
): { afterRow: Map<number, ClaudeRunActivity[]>; atEnd: ClaudeRunActivity[] } {
  const lastRow = new Map<string, number>();
  rowMessageIds.forEach((id, index) => {
    if (id !== undefined) lastRow.set(id, index);
  });
  const afterRow = new Map<number, ClaudeRunActivity[]>();
  const atEnd: ClaudeRunActivity[] = [];
  for (const activity of turn.claudeActivities) {
    const messageId = turn.claudeActivityAfter.get(activity.id);
    const row = messageId === undefined ? undefined : lastRow.get(messageId);
    if (row === undefined) atEnd.push(activity);
    else afterRow.set(row, [...(afterRow.get(row) ?? []), activity]);
  }
  return { afterRow, atEnd };
}

/** Group by user turn, keeping every message and its original order intact.
 * Fold when there is an answer after the tools, or a ready-to-answer ask_user
 * card ends the turn without closing prose.
 * Stopped, interrupted, ordinary tool-only, and errored tails stay visible. */
export function groupThreadActivity(messages: Message[], isRunning: boolean): ThreadActivityTurn[] {
  const turns: Message[][] = [];
  // Match the renderer's latest message snapshot while retaining fields a
  // partial streaming update omitted. Map insertion order is transcript order.
  const unique = new Map<string, Message>();
  for (const message of messages) {
    const previous = unique.get(message.id);
    unique.set(message.id, message.role === "assistant" && previous?.role === "assistant"
      ? { ...previous, ...message, content: message.content || previous.content, toolCalls: message.toolCalls ?? previous.toolCalls }
      : message);
  }
  for (const message of unique.values()) {
    if (message.role === "user" || turns.length === 0) turns.push([]);
    turns[turns.length - 1].push(message);
  }

  const watched = new Map<string, ClaudeRunActivity>();
  return turns.map((turn, turnIndex) => {
    const first = turn[0];
    const completion = first.role === "user" ? claudeCompletionFromMessage(first.content) : null;
    const owner = completion && watched.get(completion.id);
    if (owner && completion) owner.completion = completion;
    const activityIds = new Set<string>();
    const claudeActivities: ClaudeRunActivity[] = [];
    const claudeActivityAfter = new Map<string, string>();
    const visibleIds = new Set<string>();
    let lastToolIndex = -1;
    let finalIndex = -1;
    let questionIndex = -1;
    let interrupted = false;
    const results = new Map<string, string>(turn.flatMap((message) =>
      message.role === "tool" ? [[message.toolCallId, message.content]] : []));

    for (const [index, message] of turn.entries()) {
      if (message.role !== "assistant") continue;
      const { rest: content } = parseReasoningPrefix(message.content);
      if (content === AGENT_OS_STOPPED_RUN_MARKER || isQueuedRunMarker(content) ||
          parseAssistantErrorBody(content) || parseSendErrorBody(content)) interrupted = true;
      if (message.toolCalls?.length) {
        lastToolIndex = index;
        for (const call of message.toolCalls) {
          const output = results.get(call.id);
          const activity = output ? runActivityOf(call.function.name, output) : null;
          if (!activity || watched.has(activity.id)) continue;
          watched.set(activity.id, activity);
          claudeActivities.push(activity);
          if (call.function.name.endsWith("execute_command") && !commandWentToBackground(output!)) {
            claudeActivityAfter.set(activity.id, message.id);
          }
        }
        // A subagent's hand-over that carries a card it asked for stays out of
        // the fold too: the card is drawn under that call (subagent-cards.ts).
        // So does a fill that asks the owner to allow a new site (browser-site-allow.ts).
        if (message.toolCalls.some((call) => VISIBLE_TOOL_RESULTS.has(call.function.name) ||
            subagentCardCalls(call.function.name, results.get(call.id)).length > 0 ||
            (call.function.name === BROWSER_FILL_SECRET_TOOL && siteApprovalFromToolOutput(results.get(call.id)) !== null))) {
          visibleIds.add(message.id);
          // A partial or malformed question renders no card, and one without
          // its persisted id cannot be answered. Neither can end the turn.
          if (message.toolCalls.every((call) => {
            if (call.function.name !== "ask_user" || !questionIdFromToolOutput(results.get(call.id))) return false;
            try { return questionFromToolArgs(JSON.parse(call.function.arguments)) !== null; }
            catch { return false; }
          })) questionIndex = index;
          // Tool results and reasoning-only steps can sit between a question
          // and its introduction; another tool or prose chunk ends the search.
          for (let before = index - 1; before >= 0; before--) {
            const preceding = turn[before];
            if (preceding.role !== "assistant") continue;
            if (preceding.toolCalls?.length) break;
            if (parseReasoningPrefix(preceding.content).rest.trim()) {
              visibleIds.add(preceding.id);
              break;
            }
          }
        }
      } else if (content.trim()) {
        finalIndex = index;
      }
    }

    let toolCount = 0;
    const deliveryIndex = finalIndex > lastToolIndex
      ? finalIndex
      : questionIndex === lastToolIndex ? questionIndex : -1;
    if (!interrupted && lastToolIndex >= 0 && deliveryIndex >= 0) {
      for (const [index, message] of turn.entries()) {
        if (index >= deliveryIndex || visibleIds.has(message.id)) continue;
        if (message.role === "assistant" || message.role === "reasoning") {
          activityIds.add(message.id);
          if (message.role === "assistant") toolCount += message.toolCalls?.length ?? 0;
        }
      }
    }
    if (toolCount === 0) activityIds.clear();

    return {
      id: turn[0].id,
      messageIds: new Set(turn.map((message) => message.id)),
      activityIds,
      claudeActivities,
      claudeActivityAfter,
      completionInActivity: Boolean(owner),
      toolCount,
      durationMs: turnDurationMs(turn[0]),
      isRunning: isRunning && turnIndex === turns.length - 1,
    };
  });
}
