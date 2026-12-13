import { fileTokensToAgentText } from "@/lib/discussion/file-tokens";
import { mentionsToPlainText } from "@/lib/projects/mentions";

import type { DeliveryResult } from "./dispatch";
import {
  isClientMessagePayload,
  joinsRunningTurn,
  type ClientMessagePayload,
  type TurnDelivery,
  type TurnSurface,
} from "./types";

/**
 * The control plane ↔ `agentos` adapter contract for turn delivery
 * (apps/mastra-runtime/src/agentos-adapter.ts). It is surface-generic: the
 * agent computer sees a conversation key, a memory thread and rendered text,
 * never which table the conversation lives in, so project discussions and
 * tickets reuse it unchanged.
 *
 * Delivery: POST {@link agentosWebhookPath} with {@link TurnDeliveryBody},
 * authenticated with the tenant's gateway secret like every other control
 * plane → agent computer call. The adapter answers 2xx once it has accepted
 * the messages (a run started, or the messages joined the running one). It
 * must treat a start for a turn it is already running as accepted, so a
 * redelivery after a lost probe can never run the turn twice. A 409 means
 * the agent computer already ended that turn.
 *
 * Everything the adapter writes back goes to `/api/runtime/turns/<id>/…`
 * (messages, heartbeat, split, complete), keyed by the turn alone.
 *
 * Probe: GET {@link agentosTurnProbePath} answers `{ alive: boolean }`.
 */

export function agentosWebhookPath(agentSlug: string): string {
  return `/api/agents/${encodeURIComponent(agentSlug)}/channels/agentos/webhook`;
}

export function agentosTurnProbePath(turnId: string): string {
  return `/admin/agentos/turns/${encodeURIComponent(turnId)}`;
}

/** Stop a running turn: POST, answers `{ cancelled: boolean }` (false when it wasn't running there). */
export function agentosTurnCancelPath(turnId: string): string {
  return `/admin/agentos/turns/${encodeURIComponent(turnId)}/cancel`;
}

export type { TurnSurface } from "./types";

export type TurnDeliveryBody = {
  version: 1;
  type: "turn.deliver";
  turn: {
    id: string;
    agentSlug: string;
    /** Start deliveries so far, this one included. */
    attempt: number;
    /** A restart after the previous run was lost. */
    redelivery: boolean;
    /** These messages redirect a run already in progress rather than start one. */
    joinsRunningTurn: boolean;
    requestedBy: string | null;
    locale: string | null;
  };
  /**
   * Where the turn happens. `key` names the conversation across surfaces
   * (`group:<id>`); the adapter's thread id is `agentos:<key>`, one memory
   * thread per conversation and agent.
   */
  conversation: { key: string; surface: TurnSurface; id: string; title: string };
  /**
   * The memory the agent keeps for this conversation. `thread` is the thread
   * the old engine used, which the adapter adopts the first time so the agent
   * keeps what it knew; null when there is none. `resource` is what a new
   * thread is created under (memory-resources.ts).
   */
  memory: { thread: string | null; resource: string };
  /** The person whose message started the turn. */
  asker: { id: string; name: string | null; email: string | null } | null;
  /** String entries for the run's request context: acting user, surface ids, trigger kind. */
  requestContext: Record<string, string>;
  /** Per-turn lines for the system prompt: where the agent is, who reads the reply, how to attach files. */
  instructions: string;
  /** The conversation since the agent last spoke, rendered; read above the messages. Null when there is none. */
  context: string | null;
  messages: {
    id: string;
    parentId: string | null;
    /** The body as the agent should read it: mentions as `@Name`, files as paths. */
    text: string;
    /** The stored body, tokens and all. */
    body: string;
    createdAt: string;
    author: { kind: "person" | "agent"; id: string | null; name: string | null };
    /**
     * Files sent with the message, each at an address the agent computer
     * downloads from. Only a client's conversation sends them
     * (src/lib/client-api/files.ts); an agent computer older than 0.307.0
     * does not read the field.
     */
    files?: TurnDeliveryFile[];
  }[];
};

export type TurnDeliveryFile = { name: string; type: string | null; size: number | null; url: string };

/** What the control plane renders per delivery (prompt.ts); the rest comes from the turn row. */
export type TurnPrompt = Pick<
  TurnDeliveryBody,
  "conversation" | "memory" | "asker" | "requestContext" | "instructions" | "context"
> & {
  /** The files of the turn's messages, by message id. */
  files?: Record<string, TurnDeliveryFile[]>;
  /** A line the agent reads under a message, by message id: which of its files did not come with it. */
  notes?: Record<string, string>;
};

/** A group's conversation key; the adapter's thread id is `agentos:<key>`. */
export function groupConversationKey(channelId: string): string {
  return `group:${channelId}`;
}

/**
 * The request-context entry that names the folder a conversation's files go
 * in on the agent computer (`WORKSPACE_CONVERSATION_CONTEXT_KEY` in
 * apps/mastra-runtime/src/workspace-scope.ts, read since 0.178.0).
 */
export const WORKSPACE_CONVERSATION_CONTEXT_KEY = "workspace_conversation";

/**
 * Every turn needs a folder for its files. The agent computer treats these
 * conversations as shared by several people: it opens only
 * `users/<person>/workspace/<conversation>/`, never a personal folder. With no
 * conversation named it opens nothing under `users/` at all, and every file
 * the agent saves there is refused, starting with a Drive file it fetches (an
 * attachment, the video a Page plays).
 *
 * A conversation the old engine answered in is named by that thread
 * (`session_id`), so the agent keeps the files it has there. One that began on
 * the turn engine has no such thread, and is named by its conversation key.
 */
export function withConversationFolder(prompt: Pick<TurnPrompt, "conversation" | "requestContext">): Record<string, string> {
  const context = prompt.requestContext;
  if (context.session_id || context[WORKSPACE_CONVERSATION_CONTEXT_KEY]) return context;
  return { ...context, [WORKSPACE_CONVERSATION_CONTEXT_KEY]: prompt.conversation.key };
}

/** `names` maps `user:<id>` and `agent:<slug>` to display names (directoryNameMap). */
export function turnDeliveryBody(
  delivery: TurnDelivery,
  names: ReadonlyMap<string, string>,
  prompt: TurnPrompt,
): TurnDeliveryBody {
  const { turn } = delivery;
  const redirect = joinsRunningTurn(turn);
  const { files, notes, ...rendered } = prompt;
  return {
    version: 1,
    type: "turn.deliver",
    turn: {
      id: turn.id,
      agentSlug: turn.agent_slug,
      attempt: redirect ? turn.attempts : turn.attempts + 1,
      redelivery: turn.redeliveries > 0,
      joinsRunningTurn: redirect,
      requestedBy: turn.requested_by,
      locale: turn.locale,
    },
    ...rendered,
    requestContext: withConversationFolder(prompt),
    messages: delivery.inputs.map((message) =>
      isClientMessagePayload(message)
        ? clientDeliveryMessage(message, files?.[message.id], notes?.[message.id])
        : {
            id: message.id,
            parentId: message.parent_id,
            text: fileTokensToAgentText(mentionsToPlainText(message.body, names)),
            body: message.body,
            createdAt: message.created_at,
            author: message.author_id
              ? { kind: "person", id: message.author_id, name: names.get(`user:${message.author_id}`) ?? null }
              : { kind: "agent", id: message.agent_id, name: null },
          },
    ),
  };
}

/**
 * The sender of a client's message, as the agent computer is told. A client
 * names its own people with ids of its choosing, and on this surface the
 * agent computer otherwise reads a sender id as an Agent OS member's (a
 * group's author): Slack gives an agent's connection to the member who made
 * it by that id (`slackAccessAllowedFor`). So a client's id never travels
 * bare. Marked, it can equal no member's id, whatever the client sends.
 */
export function clientSenderId(externalId: string | null): string | null {
  return externalId ? `client:${externalId}` : null;
}

/**
 * A message from a client's conversation. Its text is the client's own: no
 * mention or file tokens of ours are read out of it, so nobody outside can
 * write one in to point the agent at a member or a Drive file. The author is
 * the client's user, named by the client's id (`clientSenderId`); the agent
 * computer keeps that person's files for the conversation under it.
 */
function clientDeliveryMessage(
  message: ClientMessagePayload,
  files: TurnDeliveryFile[] | undefined,
  note: string | undefined,
): TurnDeliveryBody["messages"][number] {
  return {
    ...(files && files.length > 0 ? { files } : {}),
    id: message.id,
    parentId: null,
    // Ours, and marked as ours: the body above it stays the client's own words.
    text: note ? `${message.body}\n\n[${note}]` : message.body,
    body: message.body,
    createdAt: message.created_at,
    author: message.agent_id
      ? { kind: "agent", id: message.agent_id, name: null }
      : { kind: "person", id: clientSenderId(message.author_external_id), name: message.author_name },
  };
}

/**
 * How a delivery answer counts. A missing route means the agent computer runs
 * an image from before the adapter: retrying can't help, so the turn fails
 * at once with a note saying the agent computer needs an update. Auth
 * failures are configuration, not weather. Everything else is retried,
 * including a 409 (the agent computer already ended the turn, and its
 * complete call settles it).
 */
export function classifyDeliveryResponse(status: number, detail: string): DeliveryResult {
  if (status >= 200 && status < 300) return { ok: true };
  const error = `agent computer answered ${status}${detail ? `: ${detail.slice(0, 300)}` : ""}`;
  if (status === 404) return { ok: false, error: UNSUPPORTED_ERROR, retryable: false };
  // The agent computer is current but doesn't have this agent (deleted, or
  // not built yet after a change): asking again won't help.
  if (status === 410) return { ok: false, error, retryable: false };
  if (status === 401 || status === 403) return { ok: false, error, retryable: false };
  return { ok: false, error, retryable: true };
}

/** How the `last_error` of a turn refused at delivery for lost access begins. */
export const ACCESS_ERROR_PREFIX = "access changed: ";

/** The `last_error` of a turn whose agent computer has no agentos adapter yet. */
export const UNSUPPORTED_ERROR = "agent computer has no agentos adapter (404)";
