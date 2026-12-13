"use client";

import * as React from "react";

/**
 * Asking an agent for its connect card from its profile card
 * (agent-profile-content.tsx): the Connect button beside an account that is
 * not connected.
 *
 * The button connects nothing itself. It posts a message into the
 * conversation that mentions the agent with the request the composer's
 * connection chip sends (`buildConnectionRequestPrompt`), and the agent
 * answers with its card under its reply, as it does when a person types the
 * same thing. Chat stays the one way an account gets connected.
 *
 * So the host of a conversation offers this only where that card is drawn
 * (an HQ group on the turn engine), and only for an agent a message there can
 * mention. Anywhere else the profile card stays read-only.
 */

/** For one agent: the function that posts the request, or null when it can't be asked here. */
export type AskAgentToConnect = (agentSlug: string) => ((request: string) => Promise<void>) | null;

const AgentConnectAskContext = React.createContext<AskAgentToConnect | null>(null);

export function AgentConnectAskProvider({
  value,
  children,
}: {
  value: AskAgentToConnect | null;
  children: React.ReactNode;
}): React.ReactElement {
  return <AgentConnectAskContext.Provider value={value}>{children}</AgentConnectAskContext.Provider>;
}

/** Posts a connect request to this agent in the conversation around it. Null where that is not possible. */
export function useAgentConnectAsk(agentSlug: string): ((request: string) => Promise<void>) | null {
  const ask = React.useContext(AgentConnectAskContext);
  return React.useMemo(() => ask?.(agentSlug) ?? null, [ask, agentSlug]);
}
