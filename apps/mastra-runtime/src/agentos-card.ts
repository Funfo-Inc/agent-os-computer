import type { TurnActivity } from "./turn-activity.js";
// The live card in an Agent OS group (live-card.ts's CardSink for `agentos`).
//
// A group message IS the card: its body is the reply's markdown and its
// `card` column the rest of the view (steps, status line, error, link
// buttons, the person it answers). The control plane stores both as given
// (src/lib/feed/turns/card.ts is the reader's side of this shape) and the web
// app renders them, so nothing here builds markup.
//
// Unlike Lark, an Agent OS group notifies on a reply's first post and on its
// completion, so a quiet card is never split, and the only size limit is the
// group's own message limit.

import { noteTurnCardOutcome, readTurnBinding, type TurnBinding, type TurnRequest } from "./agentos-turns.js";
import type { ReplyCardView } from "./lark-card.js";
import type { CardPhase, CardSink, LiveCardOutcome } from "./live-card.js";

/** The control plane's cap on a group message (MAX_DISCUSSION_MESSAGE_CHARS). */
export const AGENTOS_BODY_LIMIT = 50_000;

export type AgentOsCardState = "working" | "done" | "stopped" | "failed" | "continued";

/** What `feed_messages.card` holds. */
export type AgentOsCard = {
  state: AgentOsCardState;
  steps: string[];
  activity?: TurnActivity[];
  status: string | null;
  error: string | null;
  buttons: { label: string; url: string }[];
  mention: string | null;
  /** Connect cards the turn asked for (`request_connection`, `request_channel`); the conversation draws them. */
  requests?: TurnRequest[];
};

/** The postable the adapter recognizes as a card write (agentos-adapter.ts). */
export type AgentOsCardMessage = {
  markdown: string;
  agentosCard: AgentOsCard;
  /** The card's last write: a sealed card or the turn's finished one. */
  final: boolean;
  /** The run this card belongs to, so the write lands on that run's turn. */
  binding: TurnBinding | null;
};

export function isAgentOsCardMessage(message: unknown): message is AgentOsCardMessage {
  return Boolean(message && typeof message === "object" && "agentosCard" in message);
}

function stateFor(phase: CardPhase): AgentOsCardState {
  return phase === "approval" ? "done" : phase;
}

export function agentosCardMessage(
  view: ReplyCardView,
  phase: CardPhase,
  requestContext?: { get?: (key: string) => unknown } | null,
): AgentOsCardMessage {
  const binding = readTurnBinding(requestContext);
  return {
    markdown: view.text,
    agentosCard: {
      state: stateFor(phase),
      steps: view.steps ?? [],
      ...(view.activity?.length ? { activity: view.activity } : {}),
      // The group UI draws its own live indicator for a working card.
      status: (phase === "working" ? view.status?.replace(/^⏳\s*/u, "") : view.status) || null,
      // The group UI marks an error itself.
      error: view.error?.replace(/^❌\s*/u, "") || null,
      buttons: (view.buttons ?? []).map((button) => ({ label: button.label, url: button.url })),
      mention: view.mention ?? null,
      // Read at every frame: the card shows as soon as the agent asks, and
      // stays on the reply once the turn has ended.
      ...(binding?.requests.length ? { requests: binding.requests.map((request) => ({ ...request })) } : {}),
    },
    final: phase !== "working",
    binding,
  };
}

/** A still-streaming reply past the group limit shows its head; the finished one is split into messages. */
function clampText(view: ReplyCardView): ReplyCardView {
  if (view.text.length <= AGENTOS_BODY_LIMIT) return view;
  return { ...view, text: `${view.text.slice(0, AGENTOS_BODY_LIMIT - 2)}\n…` };
}

export const agentosCardSink: CardSink = {
  message: agentosCardMessage,
  fits: (message) => isAgentOsCardMessage(message) && message.markdown.length <= AGENTOS_BODY_LIMIT,
  clamp: clampText,
  freshAfterMs: Number.POSITIVE_INFINITY,
  // A refused write here is the control plane saying the turn ended (Stop,
  // or it already finished): there is nobody to tell.
  undelivered: () => null,
  finished: (requestContext, outcome: LiveCardOutcome) => noteTurnCardOutcome(requestContext, outcome),
  attach: (requestContext, session) => readTurnBinding(requestContext)?.attachCard(session),
  touched: (requestContext) => readTurnBinding(requestContext)?.touch(),
  drawsStepDetail: true,
  endsOnTripwire: true,
};
