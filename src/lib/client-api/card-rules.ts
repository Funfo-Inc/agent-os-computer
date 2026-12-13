import { needsAiTrainingConfirm } from "@/lib/connections/ai-training-confirm";
import { connectionLaneById, isOauthPopupLane } from "@/lib/connections/lanes";
import type { ReplyCardRequest } from "@/lib/feed/turns/card";

/**
 * The rules of a connect card in a client's conversation
 * (docs/client-api.md). Pure: the routes, the page and the tests use them.
 */

/** How long a link from `open` can be used. The sign-in pages give 15 minutes too. */
export const CARD_LINK_TTL_MS = 15 * 60 * 1000;

/** How long after a person went on to the service's sign-in we keep looking for the account. */
export const CARD_WATCH_MS = 30 * 60 * 1000;

/**
 * Where a card is finished.
 *
 * `link`: on the page `open` returns, by whoever the client lets press it. No
 * Agent OS account is needed: the person signs in to the service, nothing
 * else. Only for an account whose whole connect is that sign-in.
 *
 * `agent_os`: in the Agent OS web app, by the agent computer's owner, signed
 * in. Everything our page does not do yet (a pasted key, a QR scan, a
 * channel), and a Google account for an agent on a personal ChatGPT plan,
 * where the person has to confirm that model training is off
 * (ai-training-confirm.ts): that confirmation is not ours to skip.
 */
export type CardFinish = "link" | "agent_os";

export function cardFinish(request: ReplyCardRequest, agentModel: string | null | undefined): CardFinish {
  if (request.kind !== "connection") return "agent_os";
  const lane = connectionLaneById(request.lane);
  if (!lane || !isOauthPopupLane(lane)) return "agent_os";
  if (needsAiTrainingConfirm(lane.id, agentModel)) return "agent_os";
  return "link";
}

/**
 * Is the agent's OWN account connected? Some lanes still keep a person's own
 * connection, from before connections belonged to agents, and answer with the
 * asker's when the agent has none, saying so (`source`). Our page asks as the
 * agent computer's owner, so such an answer is the owner's own account, which
 * this agent does not act with (docs/security/connection-fallback.md): nobody
 * finished the card.
 */
export function laneConnected(status: Record<string, unknown>): boolean {
  if (status.status !== "active") return false;
  return status.source === undefined || status.source === null || status.source === "agent";
}

/**
 * May our page start a sign-in for this agent's account? Only where the agent
 * has no connection of its own yet, or one that was started and never
 * finished. A connection that exists, working or broken, is not a link's to
 * touch: starting a sign-in resets what is stored, and a sign-in over a
 * stored connection skips the checks a first one gets
 * (docs/security/oauth-callbacks.md). Repairing one is its owner's, in the
 * web app.
 */
export function laneStartable(status: Record<string, unknown>): boolean {
  // An answer about the asker's own account says the agent has none.
  if (status.source === "member") return true;
  return status.status === undefined || status.status === null || status.status === "disconnected" || status.status === "pending";
}

/** Where a lane's connect sends the person: every sign-in lane names it `authUrl`. */
export function signInAddress(started: Record<string, unknown>): string | null {
  const address = started.authUrl;
  if (typeof address !== "string") return null;
  try {
    return new URL(address).protocol === "https:" ? address : null;
  } catch {
    return null;
  }
}

/** The account a lane says it is connected as, to name in the confirmation. */
export function laneAccount(status: Record<string, unknown>): string | null {
  for (const key of ["accountEmail", "accountName", "accountLabel", "login", "username", "channelTitle", "displayName"]) {
    const value = status[key];
    if (typeof value === "string" && value.trim()) return value.trim().slice(0, 200);
  }
  return null;
}
