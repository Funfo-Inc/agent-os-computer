"use client";

import * as React from "react";

import { laneStateFor, type ConnectionLaneStatus } from "@/components/agents/connections-checklist";
import { ChatComposerContext } from "@/components/chat/chat-composer-context";
import { CopilotChannelRequestCard } from "@/components/chat/channel-request-card";
import { CopilotConnectionRequestCard } from "@/components/chat/connection-request-card";
import { useRuntimeResource } from "@/components/settings/use-runtime-resource";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { connectionLaneById } from "@/lib/connections/lanes";
import type { ReplyCardRequest } from "@/lib/feed/turns/card";
import { useT } from "@/lib/i18n";
import { settingsKeys } from "@/lib/query/keys";

/**
 * The connect cards an agent asked for in a conversation, under its reply.
 *
 * They are the cards web chat shows for `request_connection` and
 * `request_channel`, with the same connect flows inside (an OAuth popup, a
 * pasted key, a QR code). Two things differ in a conversation several people
 * read:
 *
 * - **Who can finish one.** Everyone sees that the agent asked. Only someone
 *   who manages the agent's connections gets the card itself; the others get
 *   a line that says who can. The server decides again on every write.
 * - **Who tells the agent.** In web chat the card sends the agent a
 *   confirmation turn when it sees the connection complete. Here every open
 *   browser sees that, so only the one whose person used the card sends, and
 *   the host posts it with an id derived from the reply, so a second sender
 *   can never add a second message.
 */

export type ConnectContinuation = {
  /** The agent whose reply asked. */
  agentSlug: string;
  /** The confirmation as the agent reads it (`[Connected: …]`). */
  text: string;
  /** The same for every browser on this card: what makes the post happen once. */
  key: string;
  /** The thread the reply is in, so the agent continues there. */
  parentId: string | null;
};

/**
 * Cards this browser's person has used, by continuation key. Kept for the
 * page's life, not the card's: a long conversation re-mounts its messages as
 * it scrolls, and a connect that finishes in a popup must still find its card
 * marked when the list comes back.
 */
const usedCards = new Set<string>();

export function ReplyConnectRequests({
  requests,
  agentSlug,
  agentName,
  turnId,
  parentId,
  onConnected,
}: {
  requests: readonly ReplyCardRequest[];
  /** Null while the directory hasn't named the reply's agent: nothing can be drawn yet. */
  agentSlug: string | null;
  agentName: string | null;
  turnId: string | null | undefined;
  parentId: string | null;
  /** Posts the confirmation into the conversation. Absent where the host can't: the card then says to mention the agent. */
  onConnected: ((continuation: ConnectContinuation) => Promise<unknown>) | null;
}): React.ReactElement | null {
  if (!agentSlug || requests.length === 0) return null;
  return (
    <div data-reply-connect-requests className="space-y-2">
      {requests.map((request) => {
        const target = request.kind === "connection" ? `connection:${request.lane}` : `channel:${request.platform}`;
        return (
          <ConnectRequest
            key={target}
            request={request}
            agentSlug={agentSlug}
            agentName={agentName ?? agentSlug}
            continuationKey={turnId ? `${turnId}:${target}` : null}
            parentId={parentId}
            onConnected={onConnected}
          />
        );
      })}
    </div>
  );
}

function ConnectRequest({
  request,
  agentSlug,
  agentName,
  continuationKey,
  parentId,
  onConnected,
}: {
  request: ReplyCardRequest;
  agentSlug: string;
  agentName: string;
  continuationKey: string | null;
  parentId: string | null;
  onConnected: ((continuation: ConnectContinuation) => Promise<unknown>) | null;
}): React.ReactElement {
  // Marked by the first press or key inside the card: this browser's person
  // is the one connecting. Someone who only has the group open never sends.
  const markUsed = React.useCallback(() => {
    if (continuationKey) usedCards.add(continuationKey);
  }, [continuationKey]);

  const send = React.useMemo(() => {
    if (!onConnected || !continuationKey) return null;
    return async (text: string) => {
      if (!usedCards.has(continuationKey)) return;
      await onConnected({ agentSlug, text, key: continuationKey, parentId });
    };
  }, [onConnected, continuationKey, agentSlug, parentId]);

  // The tool result the web chat card reads its agent from.
  const result = React.useMemo(() => JSON.stringify({ ok: true, agent_slug: agentSlug }), [agentSlug]);

  return (
    <div onPointerDownCapture={markUsed} onKeyDownCapture={markUsed}>
      <ChatComposerContext.Provider value={send}>
        {request.kind === "connection" ? (
          <ConnectionRequest request={request} agentSlug={agentSlug} agentName={agentName} result={result} />
        ) : (
          <CopilotChannelRequestCard parameters={{ platform: request.platform, note: request.note }} result={result} />
        )}
      </ChatComposerContext.Provider>
    </div>
  );
}

const NO_SCOPES: readonly string[] = [];

function ConnectionRequest({
  request,
  agentSlug,
  agentName,
  result,
}: {
  request: Extract<ReplyCardRequest, { kind: "connection" }>;
  agentSlug: string;
  agentName: string;
  result: string;
}): React.ReactElement | null {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const lane = connectionLaneById(request.lane);
  // The card's own key and fetch (connection-request-card.tsx), so the two
  // share one request: this only reads whether the viewer may manage it.
  const { data: status, error, loading } = useRuntimeResource<ConnectionLaneStatus | null>(
    settingsKeys.runtime(`connections:${request.lane}:${agentSlug}`),
    React.useCallback(
      async (id: string, signal: AbortSignal) => {
        const r = await apiFetch(
          `/api/admin/tenants/${id}/connections/${request.lane}?agent=${encodeURIComponent(agentSlug)}`,
          { cache: "no-store", signal },
        );
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return (await r.json()) as ConnectionLaneStatus;
      },
      [apiFetch, agentSlug, request.lane],
    ),
  );

  const card = (
    <CopilotConnectionRequestCard
      parameters={{ lane: request.lane, note: request.note }}
      result={result}
      followUps={false}
    />
  );
  // A lane this build doesn't know: the card says so itself.
  if (!lane) return card;
  if (loading && !status && !error) return null;
  const connected = status ? laneStateFor(lane, status, NO_SCOPES) === "done" : false;
  // Someone who can't see this agent's connections gets an error here, and
  // someone who can see but not manage them gets `canManage: false`.
  if (!connected && (error || status?.canManage === false)) {
    return (
      <p data-reply-connect-request="others" className="text-xs leading-5 text-muted-foreground">
        {t("{agent} asked to connect {brand}. Only someone who manages {agent}'s connections can do that here.", {
          agent: agentName,
          brand: t(lane.brand),
        })}
      </p>
    );
  }
  return card;
}
