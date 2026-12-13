import { isPlainObject } from "@/components/chat/stream-parsers";
import type { ChatMessage } from "@/components/shell/types";
import { subagentCardCalls } from "@/lib/chat/subagent-cards";
import {
  parseAgentQuestionPayload,
  type AgentQuestionPayload,
} from "@/lib/agent-questions/validation";

/**
 * Pure `ask_user` transcript reading, shared by the interactive card
 * (`ask-user-card.tsx`) and the conversation shell. Kept out of both so the
 * gating rules can be tested without mounting CopilotKit.
 */

/**
 * The ask_user tool's card args arrive as the model wrote them (snake_case
 * input schema, possibly partial while streaming); adapt to the canonical
 * payload shape and validate with the shared parser. Null = still streaming
 * or malformed. Also used by the conversation shell to rebuild the thread's
 * asked questions from stored tool calls (the answer caption's popup).
 */
export function questionFromToolArgs(parameters: unknown): AgentQuestionPayload | null {
  if (!isPlainObject(parameters)) return null;
  return parseAgentQuestionPayload({
    question: parameters.question,
    header: parameters.header,
    options: parameters.options,
    multiSelect: parameters.multi_select ?? parameters.multiSelect,
    allowFreeText: parameters.allow_free_text ?? parameters.allowFreeText,
  });
}

/**
 * The `ask_user` tool answers with `{ question_id }`. Cards receive that as
 * the already-stringified tool result; the conversation shell reads the same
 * value straight off the stored tool call, where it is still an object. Accept
 * both so one parser serves both callers. Null = the tool hasn't returned yet
 * (or returned something else), which means there is no question to answer.
 */
export function questionIdFromToolOutput(output: unknown): string | null {
  let value = output;
  if (typeof value === "string") {
    const text = value.trim();
    if (!text.startsWith("{")) return null;
    try {
      value = JSON.parse(text);
    } catch {
      return null;
    }
  }
  if (!isPlainObject(value)) return null;
  const id = value.question_id ?? value.questionId;
  return typeof id === "string" && id.length > 0 ? id : null;
}

/**
 * The id of the question the thread is currently waiting on, or null if it
 * isn't waiting on one. Walks back from the tail and stops at whichever comes
 * first:
 *
 * - a user turn — that's the answer the agent asked for (whatever its shape),
 *   so nothing behind it is still open;
 * - an `ask_user` call — the live question, if it has rendered a card and
 *   returned an id.
 *
 * Derived from the transcript rather than from which cards are mounted: above
 * ~50 messages the message view is virtualized, so card lifecycle tracks
 * scroll position, not question state.
 */
export function openTailQuestionId(messages: readonly ChatMessage[]): string | null {
  for (let idx = messages.length - 1; idx >= 0; idx -= 1) {
    const message = messages[idx];
    if (message.role === "human") return null;
    // A subagent's question rides in its hand-over's result
    // (lib/chat/subagent-cards.ts); its last one is the live one.
    const nested = message.toolCall
      ? subagentCardCalls(message.toolCall.name, message.toolCall.output).filter((call) => call.toolName === "ask_user").at(-1)
      : undefined;
    if (nested) {
      if (!questionFromToolArgs(nested.parameters)) return null;
      return questionIdFromToolOutput(nested.result);
    }
    if (message.toolCall?.name !== "ask_user") continue;
    // Args still streaming or malformed: the card renders nothing, and the
    // composer must never be hidden for an invisible question. Same for a call
    // that hasn't returned its question_id yet.
    if (!questionFromToolArgs(message.toolCall.input)) return null;
    return questionIdFromToolOutput(message.toolCall.output);
  }
  return null;
}
