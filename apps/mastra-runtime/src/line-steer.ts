// One reply, not two, when a LINE customer writes again quickly.
//
// A message a customer sends while the agent is still answering joins the
// running turn (channel-dispatch.ts): core puts it into the conversation
// between two steps, and the agent goes on with both in front of it. On LINE
// everything a turn writes is held and goes out as one reply when the turn
// ends (line-adapter.ts `holdReplies`). So when the new message joins after
// the agent had already written its answer to the first one, both answers
// went out together: two replies in one go.
//
// This step hook sees the message join (a new customer message in the
// conversation since the last step) and, while the earlier words are still
// held, drops them and tells the agent to write one reply that answers both.
// If the agent then writes nothing new, the dropped words go after all
// (`dropHeldText`), so the customer is never left with nothing.
//
// The other kind of double reply needs no hook into a running turn: the
// first reply had already gone out when the next message arrived, a few
// seconds later, often written before the customer had read it. The new turn
// is told how recently its last reply went out, so it adds what is new
// instead of answering again.
//
// In a LINE group a member's follow-up mention joins only their own running
// turn (channel-dispatch.ts), so the first half applies there too. The second
// doesn't: a group's last reply may have gone to someone else. A chat that is
// with staff sends nothing anyway.

import type { ProcessInputStepArgs, ProcessInputStepResult, Processor } from "@mastra/core/processors";

import { isLineGroupChatId, type LineAdapter } from "./line-adapter.js";

/** A reply that went out this recently may not have been read when the next message was written. */
export const RECENT_REPLY_MS = 30_000;

export const LINE_JOINED_NOTE =
  "The customer wrote again before your reply went out. Nothing you have written since their earlier message " +
  "was sent, and it never will be: it is dropped (pictures and files you sent still go). Write one complete " +
  "reply that answers their earlier message and the new one together. It is the only text they will get.";

export const LINE_SENT_IN_TURN_NOTE =
  "Part of your reply already reached the customer, and they wrote again while you were still working. " +
  "Don't repeat what you already sent: answer only what is new.";

/** The note for a turn whose customer got the agent's last reply `elapsedMs` before writing this message. */
export function recentReplyNote(elapsedMs: number): string {
  const seconds = Math.round(elapsedMs / 1000);
  const when =
    seconds < 1
      ? "just before this message came in"
      : `${seconds} second${seconds === 1 ? "" : "s"} before this message came in`;
  return (
    `Your last reply reached the customer ${when}, so they may have written it before reading that reply. ` +
    "Don't repeat what that reply said: answer only what is new."
  );
}

/** What this hook needs from an agent's LINE adapter. */
export type LineReplies = Pick<LineAdapter, "dropHeldText" | "settleHeld" | "lastSentTime" | "withStaff">;

const repliesByAgent = new Map<string, LineReplies>();

/** The agent's LINE adapter, for its runs' steps to find. A reconnect registers its new adapter. */
export function registerLineReplies(agentSlug: string, replies: LineReplies): void {
  repliesByAgent.set(agentSlug, replies);
}

export function lineRepliesFor(agentSlug: string): LineReplies | undefined {
  return repliesByAgent.get(agentSlug);
}

/** For tests. */
export function __clearLineReplies(): void {
  repliesByAgent.clear();
}

type StepState = {
  /** The customer messages already in the conversation at the last step. */
  seen?: Set<string>;
  /** When the turn's first step ran. */
  startedAt?: number;
  /** The note every later step of this turn carries (core resets the system messages each step). */
  note?: string;
};

type StoredMessage = {
  id?: unknown;
  role?: unknown;
  createdAt?: unknown;
  content?: { metadata?: { signal?: { type?: unknown } } };
};

/** Clock slack when telling a message that joined this turn from one written before it. */
const JOIN_SLACK_MS = 2_000;

/** The LINE chat a run answers, from the channel context core gave it. */
function lineChatOf(requestContext: ProcessInputStepArgs["requestContext"]): { threadId: string; isGroup: boolean } | null {
  const channel = requestContext?.get?.("channel") as
    | { platform?: unknown; isDM?: unknown; threadId?: unknown }
    | undefined;
  if (channel?.platform !== "line" || typeof channel.threadId !== "string") return null;
  const isGroup = channel.isDM !== true || isLineGroupChatId(channel.threadId.replace(/^line:/, ""));
  return { threadId: channel.threadId, isGroup };
}

/** A message the customer sent: core keeps it as a `user` signal (or, from older paths, a user message). */
function isCustomerMessage(message: StoredMessage): boolean {
  if (message.role === "user") return true;
  return message.role === "signal" && message.content?.metadata?.signal?.type === "user";
}

function customerMessageIds(messages: StoredMessage[]): string[] {
  return messages.filter(isCustomerMessage).flatMap((message) => (typeof message.id === "string" ? [message.id] : []));
}

/**
 * A customer message that joined the running turn: a `user` signal core added
 * after the turn started. An older message brought back into the conversation
 * (memory recall) doesn't count.
 */
function joinedSince(message: StoredMessage, startedAt: number): boolean {
  if (message.role !== "signal" || message.content?.metadata?.signal?.type !== "user") return false;
  const created =
    message.createdAt instanceof Date
      ? message.createdAt.getTime()
      : typeof message.createdAt === "string"
        ? Date.parse(message.createdAt)
        : Number.NaN;
  return Number.isNaN(created) || created >= startedAt - JOIN_SLACK_MS;
}

/** Whether the turn was started by the customer, not by a reminder (a failed turn run again, a task). */
function startedByCustomer(messages: StoredMessage[]): boolean {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i];
    if (message && (message.role === "user" || message.role === "signal")) return isCustomerMessage(message);
  }
  return false;
}

export class LineSteerNotes implements Processor<"line-steer-notes"> {
  readonly id = "line-steer-notes" as const;
  readonly name = "LineSteerNotes";

  constructor(
    private readonly options: {
      agentSlug: string;
      now?: () => number;
      replies?: (agentSlug: string) => LineReplies | undefined;
    },
  ) {}

  async processInputStep(args: ProcessInputStepArgs): Promise<ProcessInputStepResult | undefined> {
    const chat = lineChatOf(args.requestContext);
    if (!chat) return undefined;
    const { threadId } = chat;
    const replies = (this.options.replies ?? lineRepliesFor)(this.options.agentSlug);
    if (!replies || replies.withStaff(threadId)) return undefined;
    const now = this.options.now ?? Date.now;
    const state = args.state as StepState;
    const messages = (args.messageList?.get.all.db() ?? args.messages ?? []) as StoredMessage[];
    if (!state.seen || state.startedAt === undefined) {
      state.seen = new Set(customerMessageIds(messages));
      state.startedAt = now();
      const sentAt = replies.lastSentTime(threadId);
      if (!chat.isGroup && sentAt !== null && state.startedAt - sentAt <= RECENT_REPLY_MS && startedByCustomer(messages)) {
        state.note = recentReplyNote(state.startedAt - sentAt);
      }
    } else {
      const { seen, startedAt } = state;
      const joined = messages.filter(
        (message) => typeof message.id === "string" && !seen.has(message.id) && joinedSince(message, startedAt),
      );
      for (const message of joined) seen.add(message.id as string);
      if (joined.length > 0) {
        // The previous step's words may still be on their way to the hold.
        await replies.settleHeld(threadId);
        if (replies.dropHeldText(threadId) > 0) {
          state.note = LINE_JOINED_NOTE;
        } else {
          const sentAt = replies.lastSentTime(threadId);
          if (sentAt !== null && sentAt >= state.startedAt) state.note = LINE_SENT_IN_TURN_NOTE;
        }
      }
    }

    if (!state.note) return undefined;
    return { systemMessages: [...args.systemMessages, { role: "system", content: state.note }] };
  }
}
