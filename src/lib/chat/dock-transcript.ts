import {
  buildAgentMentionDirective,
  formatMentionInsertion,
  matchMentionTokens,
  mentionedAgents,
  MAX_MENTIONED_AGENTS,
  type MentionableAgent,
} from "@/components/chat/agent-mention";
import {
  AGENT_MENTION_TAG,
  DOCK_REPLY_TAG,
  TEMPLATE_BLOCK_TAGS,
  isHiddenTemplateTag,
  isTokenDirectiveTag,
  splitTemplateBlocks,
  wrapTemplateBlock,
} from "@/components/chat/slash-command-templates";
import { parseAssistantErrorBody } from "@/components/chat/message-transforms";
import type { ChatMessage } from "@/components/shell/types";
import { parseAgentQuestionPayload, type AgentQuestionPayload } from "@/lib/agent-questions/validation";
import { formatFileToken, parseFileTokens, stripFileTokens } from "@/lib/discussion/file-tokens";
import type { ReplyCard } from "@/lib/feed/turns/card";
import {
  CARD_COPY,
  cardFooter,
  compactSteps,
  detectCardLang,
  stepLabel,
  type CardLang,
} from "@/lib/feed/turns/card-steps";
import { formatMention, mentionsToPlainText, parseMentions } from "@/lib/projects/mentions";

/**
 * A private chat thread read as a project dock conversation.
 *
 * Every project dock shows the same conversation: people's messages and each
 * agent's answer as one live card, with the work that produced it folded
 * into the card's step lines instead of shown as tool calls and mid-turn
 * narration. A chat thread stores the whole turn, so this folds
 * `GET /api/chat/sessions/:id/messages` down to what a turn-engine reply
 * would have been (its final text block on a finished card), for docks with
 * no project to anchor to (the Projects home's Project Manager). A run still
 * going is folded from its stream instead (`liveRunToDockMessage`).
 *
 * `@agent` works the way it does in chat, not in a discussion: there is one
 * agent on the other side, so a mention asks it to hand that work over with
 * `agent_run` (`dockBodyToChatTurn`), and its reply relays the result.
 *
 * Pure: no React, no fetch — the dock hook supplies the rows and identities.
 */

/** The fields of one `…/messages` row this fold reads. */
export type StoredChatRow = {
  id: string;
  role: "user" | "assistant" | "tool" | "system";
  content: string | null;
  created_at: string;
  sender_user_id?: string | null;
  attachments?: { driveObjectId: string; filename: string }[];
  tool_call?: { name: string; input?: unknown; status?: string } | null;
};

/** Structurally a `DiscussionMessageData`, so the dock renders it as-is. */
export type DockTranscriptMessage = {
  id: string;
  parent_id: null;
  author_id: string | null;
  agent_id: string | null;
  agent: { id: string; slug: string; name: string } | null;
  body: string;
  created_at: string;
  updated_at: string;
  /** An agent reply's live card, and its message status (`streaming` / `complete` / `failed`). */
  card?: ReplyCard;
  status?: string;
  /** The chat run behind a card still being written: what Stop cancels. */
  turn_id?: string | null;
};

/** A card the agent computer didn't write: nobody to name, nothing interrupted. */
function dockCard(card: Pick<ReplyCard, "state" | "steps" | "status" | "error">): ReplyCard {
  return { ...card, buttons: [], mention: null, requestedBy: null, interrupted: false, requests: [] };
}

/** The card's language: the asker's words when they tell, else the app's. */
function turnLang(userText: string, fallback: CardLang): CardLang {
  return detectCardLang(userText) ?? fallback;
}

function elapsed(from: string | number, to: string | number): number | null {
  const ms = new Date(to).getTime() - new Date(from).getTime();
  return Number.isFinite(ms) && ms > 0 ? ms : null;
}

/**
 * `ask_user` ends the agent's turn on a question card. The dock has no card,
 * so the question and its options become the reply's text; the person
 * answers by writing back, which supersedes the open question server-side.
 */
function questionText(input: unknown): string | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const args = input as Record<string, unknown>;
  const question: AgentQuestionPayload | null = parseAgentQuestionPayload({
    question: args.question,
    header: args.header,
    options: args.options,
    multiSelect: args.multi_select ?? args.multiSelect,
    allowFreeText: args.allow_free_text ?? args.allowFreeText,
  });
  if (!question) return null;
  const options = question.options.map((option) =>
    option.description ? `- **${option.label}** — ${option.description}` : `- **${option.label}**`,
  );
  return [question.question, options.join("\n")].filter(Boolean).join("\n\n");
}

/**
 * The dock shows only a turn's final text block, so every turn tells the agent
 * so — the counterpart of a discussion run's reply instruction. Without it an
 * agent answers as in chat, spreading the answer across the turn, and the
 * dock could show just a closing line. Read by the agent, so localized.
 */
export const DOCK_REPLY_INSTRUCTION =
  "This message was sent from the chat panel on the Projects page, which shows the person only your final message of this turn. Make that final message your complete reply: everything they need from this turn (answers, findings you relay from other agents, what you created), written to them — no preamble about what you are about to do, and keep it short unless detail was asked for.";

/**
 * What a dock send puts on the chat wire. The dock composer writes mention
 * and file tokens; a chat turn takes the person's words with `@Name` in place
 * (how the agent and every chat surface read them), the files as attachment
 * ids, the same `<agent-mention>` hand-off block the chat composer appends
 * when agents were mentioned, and the hidden `<dock-reply>` instruction.
 */
export function dockBodyToChatTurn(
  body: string,
  mentionable: readonly MentionableAgent[],
  t: Parameters<typeof buildAgentMentionDirective>[1],
): { content: string; attachmentIds: string[] } {
  const mentions = parseMentions(body)
    .flatMap((mention) => mention.kind === "agent"
      ? mentionable.filter((agent) => agent.slug.toLowerCase() === mention.ref.toLowerCase()).slice(0, 1)
      : [])
    .slice(0, MAX_MENTIONED_AGENTS);
  // An agent sharing its name with another is written by slug, as the chat
  // composer inserts it, so the mention reads back to the right one.
  const names = new Map(mentionable.map((agent) => [
    `agent:${agent.slug}`,
    formatMentionInsertion(agent, mentionable).trim().slice(1),
  ]));
  const words = mentionsToPlainText(stripFileTokens(body), names).trim();
  const content = [
    words,
    mentions.length > 0 ? wrapTemplateBlock(AGENT_MENTION_TAG, buildAgentMentionDirective(mentions, t)) : "",
    wrapTemplateBlock(DOCK_REPLY_TAG, t(DOCK_REPLY_INSTRUCTION)),
  ]
    .filter(Boolean)
    .join("\n\n");
  return { content, attachmentIds: parseFileTokens(body).map((file) => file.id) };
}

/**
 * A user row's words as the dock shows them: the `<agent-mention>` hand-off
 * and `<dock-reply>` instruction collapse away, the `@Name`s the hand-off was
 * composed from become mention chips again, and a slash command sent from
 * chat reads as `/command`.
 */
function userWords(content: string, mentionable: readonly MentionableAgent[]): string {
  const parts = splitTemplateBlocks(content, TEMPLATE_BLOCK_TAGS);
  const handedOff = parts.some((part) => part.kind === "template" && part.id === AGENT_MENTION_TAG);
  const words = parts
    .map((part) => part.kind === "text"
      ? part.text
      : isTokenDirectiveTag(part.id) || isHiddenTemplateTag(part.id) ? "" : `/${part.id}`)
    .join("")
    .trim();
  if (!handedOff) return words;
  const handedTo = mentionedAgents(words, mentionable);
  // Back to front, so earlier offsets stay valid as tokens replace names.
  return matchMentionTokens(words, handedTo).reverse().reduce(
    (text, match) =>
      text.slice(0, match.start) +
      formatMention({ kind: "agent", ref: match.agent.slug, label: match.agent.name }) +
      text.slice(match.end),
    words,
  );
}

export function chatRowsToDockMessages(
  rows: readonly StoredChatRow[],
  input: {
    agent: { id: string; slug: string; name: string };
    /** Who wrote a user row that carries no sender (the thread owner's own). */
    callerUserId: string | null;
    /**
     * The user message an in-flight run is answering. Its turn is still being
     * written, so — like a discussion, where the reply lands only when the
     * run ends — the dock shows the pending row instead of a partial answer.
     */
    activeTurnUserMessageId?: string | null;
    /** Agents a hand-off may name, to draw their `@Name`s as chips. */
    mentionable?: readonly MentionableAgent[];
    /** The card language when the asker's words don't tell (the app's locale). */
    cardLang?: CardLang;
  },
): DockTranscriptMessage[] {
  type Reply = { id: string; createdAt: string; text: string | null; question: string | null };
  type Turn = { askedAt: string | null; lastAt: string | null; lang: CardLang; steps: { label: string; error: boolean }[] };
  const out: DockTranscriptMessage[] = [];
  // Asserted so the loop doesn't narrow it to `null`: `flush` resets it.
  let reply = null as Reply | null;
  let turn: Turn = { askedAt: null, lastAt: null, lang: input.cardLang ?? "en", steps: [] };
  let withholding = false;

  const flush = () => {
    const body = reply ? [reply.text, reply.question].filter(Boolean).join("\n\n") : "";
    if (reply && body && !withholding) {
      out.push({
        id: reply.id,
        parent_id: null,
        author_id: null,
        agent_id: input.agent.id,
        agent: input.agent,
        body,
        created_at: reply.createdAt,
        updated_at: reply.createdAt,
        card: dockCard({
          state: "done",
          steps: compactSteps(turn.steps, turn.lang),
          status: cardFooter({
            outcome: "done",
            steps: turn.steps.length,
            durationMs: turn.askedAt && turn.lastAt ? elapsed(turn.askedAt, turn.lastAt) : null,
          }, turn.lang),
          error: null,
        }),
        status: "complete",
      });
    }
    reply = null;
  };

  for (const row of rows) {
    if (row.role === "user") {
      flush();
      withholding = Boolean(input.activeTurnUserMessageId) && row.id === input.activeTurnUserMessageId;
      const text = userWords(row.content ?? "", input.mentionable ?? []);
      turn = { askedAt: row.created_at, lastAt: null, lang: turnLang(text, input.cardLang ?? "en"), steps: [] };
      // Same layout the dock composer sends: words first, file tokens after.
      const tokens = (row.attachments ?? []).map((file) =>
        formatFileToken({ id: file.driveObjectId, name: file.filename }),
      );
      const body = [text, ...tokens].filter(Boolean).join(text ? "\n" : " ");
      if (!body) continue;
      out.push({
        id: row.id,
        parent_id: null,
        author_id: row.sender_user_id ?? input.callerUserId,
        agent_id: null,
        agent: null,
        body,
        created_at: row.created_at,
        updated_at: row.created_at,
      });
      continue;
    }
    if (row.role === "system") continue;
    turn.lastAt = row.created_at;

    if (row.tool_call) {
      const label = stepLabel(row.tool_call.name, turn.lang);
      if (label) turn.steps.push({ label, error: row.tool_call.status === "err" });
      if (row.tool_call.name !== "ask_user") continue;
      const question = questionText(row.tool_call.input);
      if (!question) continue;
      reply = { id: row.id, createdAt: row.created_at, text: reply?.text ?? null, question };
      continue;
    }
    const text = row.content?.trim();
    if (!text) continue;
    // A later text block is the newer answer; it also moves past any
    // question asked before it.
    reply = { id: row.id, createdAt: row.created_at, text, question: null };
  }
  flush();
  return out;
}

/** Where a run the dock follows stands, as far as its stream has told. */
export type LiveRunOutcome = "working" | "done" | "stopped" | "failed";

/** The fold's queued / stopped placeholders, never reply text. */
const PLACEHOLDER_BODY = /^__funfo_/;

/**
 * The card for a run the dock is following, folded from its stream
 * (`createRunFold` rows): the steps so far, the reply as it is written (the
 * latest text block, as a finished reply keeps only its last one), and Stop
 * while it works. Once the run ends the card stands until the stored
 * transcript has the reply.
 */
export function liveRunToDockMessage(input: {
  /** Null until the send's answer names the run: no Stop yet. */
  runId: string | null;
  agent: { id: string; slug: string; name: string };
  rows: readonly ChatMessage[];
  /** What the person asked, which picks the card's language. */
  askedText: string;
  cardLang: CardLang;
  startedAt: number;
  now: number;
  outcome: LiveRunOutcome;
}): DockTranscriptMessage {
  const lang = turnLang(input.askedText, input.cardLang);
  const steps: { label: string; error: boolean }[] = [];
  let text = "";
  let error: string | null = null;
  for (const row of input.rows) {
    if (row.toolCall) {
      const label = stepLabel(row.toolCall.name, lang);
      if (label) steps.push({ label, error: row.toolCall.status === "err" });
      continue;
    }
    const failure = parseAssistantErrorBody(row.body);
    if (failure) {
      error = failure.detail ?? failure.reason;
      continue;
    }
    if (row.role === "agent" && !row.approval && row.body.trim() && !PLACEHOLDER_BODY.test(row.body)) {
      text = row.body;
    }
  }
  const outcome = input.outcome === "done" && error ? "failed" : input.outcome;
  const working = outcome === "working";
  return {
    id: `run:${input.runId ?? "pending"}`,
    parent_id: null,
    author_id: null,
    agent_id: input.agent.id,
    agent: input.agent,
    body: text,
    created_at: new Date(input.startedAt).toISOString(),
    updated_at: new Date(input.now).toISOString(),
    card: dockCard({
      state: working ? "working" : outcome,
      steps: compactSteps(steps, lang),
      status: working
        ? CARD_COPY[lang].working
        : cardFooter({ outcome, steps: steps.length, durationMs: elapsed(input.startedAt, input.now) }, lang),
      error: outcome === "failed" ? error : null,
    }),
    status: working ? "streaming" : outcome === "failed" ? "failed" : "complete",
    turn_id: working ? input.runId : null,
  };
}

/** The card while the run has nothing to show yet, or its stream can't be followed. */
export function workingDockMessage(input: {
  runId: string | null;
  agent: { id: string; slug: string; name: string };
  askedText: string;
  cardLang: CardLang;
  startedAt: number;
}): DockTranscriptMessage {
  return liveRunToDockMessage({ ...input, rows: [], now: input.startedAt, outcome: "working" });
}
