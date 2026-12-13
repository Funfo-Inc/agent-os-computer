/**
 * What one account says on an agent's profile card
 * (src/components/agents/agent-profile-card.tsx): the card that opens over an
 * agent's picture in a group, a project discussion or a ticket, and the badge
 * on that picture. Pure, so the rules are tested without React.
 *
 * The card reads each account exactly as the composer's connection chips do
 * (the same status routes, the same `laneStateFor` / `mcpConnectionState`),
 * with one difference. The chips stay quiet about an account they cannot
 * read; a card that left it out would say the agent needs nothing there, so
 * it names the account and says its status is unavailable.
 */

/** A read of one account's status: still on its way, failed, or answered. */
export type ProfileRead = "loading" | "failed" | "loaded";

/** The answer's own reading (`laneStateFor`, `mcpConnectionState`); null with no answer. */
export type ProfileAnswer = "done" | "pending" | "error" | "unknown" | null;

export type ProfileConnectionState = "connected" | "not_connected" | "attention" | "checking" | "unavailable";

export function profileConnectionState(read: ProfileRead, answer: ProfileAnswer): ProfileConnectionState {
  if (read === "loading") return "checking";
  // No answer, or one that cannot say (a sign-in kept on a sleeping agent computer).
  if (read === "failed" || answer === null || answer === "unknown") return "unavailable";
  if (answer === "done") return "connected";
  return answer === "error" ? "attention" : "not_connected";
}

/** The line under the account's name, as a translation key. A connected account shows who instead, when known. */
export const PROFILE_CONNECTION_LABEL: Record<ProfileConnectionState, string> = {
  connected: "Connected",
  not_connected: "Not connected",
  attention: "Needs attention",
  checking: "Checking…",
  unavailable: "Status unavailable",
};

/** The dot beside it: green for connected, orange for what needs someone, none while nothing is known. */
export function profileConnectionDot(state: ProfileConnectionState): "connected" | "needs" | null {
  if (state === "connected") return "connected";
  return state === "not_connected" || state === "attention" ? "needs" : null;
}

/**
 * Does this account's row offer Connect? The button asks the agent for its
 * connect card in the conversation, so it is there only when every step
 * after the press can happen:
 *
 * - the account needs someone (not connected, or connected and broken);
 * - the agent asks for it with a card (`asksWithCard`: a tool server has no
 *   card, it is signed in to on the agent's Connections tab);
 * - the viewer may complete that card (`canManage`): to anyone else the
 *   agent's reply would only say who can;
 * - the conversation can deliver the request and draws the card (`canAsk`).
 */
export function profileConnectOffered(input: {
  state: ProfileConnectionState;
  asksWithCard: boolean;
  canManage: boolean;
  canAsk: boolean;
}): boolean {
  return input.canAsk && input.asksWithCard && input.canManage && profileConnectionDot(input.state) === "needs";
}

/**
 * The badge on the agent's picture: one account's logo, and how it stands.
 * `needs` draws an orange dot on it, `unknown` draws the logo greyed.
 */
export type ProfileBadge = { key: string; tone: "connected" | "needs" | "unknown" };

/**
 * Which account the badge shows. A picture has room for one logo, so the
 * first account that needs someone wins (the dot then belongs to the logo it
 * sits on), then the first connected one, then the first of any. Nothing is
 * shown until every account has answered: a badge that settled early could
 * show a connected logo and then swap to another one with a dot.
 */
export function profileBadge(
  rows: readonly { key: string; state: ProfileConnectionState }[],
): ProfileBadge | null {
  if (rows.some((row) => row.state === "checking")) return null;
  const needs = rows.find((row) => profileConnectionDot(row.state) === "needs");
  if (needs) return { key: needs.key, tone: "needs" };
  const connected = rows.find((row) => row.state === "connected");
  if (connected) return { key: connected.key, tone: "connected" };
  // None could be read (a sign-in kept on a sleeping agent computer): the
  // agent still works with the account, and nothing says it is connected.
  return rows[0] ? { key: rows[0].key, tone: "unknown" } : null;
}

/**
 * The card's description: the agent's own, one paragraph per line break,
 * never its HTML profile (a page of its own on the chat screen). Long ones
 * are cut by the card (`line-clamp`), so only whitespace is tidied here.
 */
export function profileDescription(...candidates: (string | null | undefined)[]): string | null {
  for (const candidate of candidates) {
    const text = candidate?.replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
    if (text) return text;
  }
  return null;
}
