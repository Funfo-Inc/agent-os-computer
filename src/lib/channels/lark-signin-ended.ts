/**
 * The `lark_signin_ended` inbox notification: a person's own Lark sign-in on
 * an agent ended without anyone choosing it. Lark ends a sign-in that goes 7
 * days without use (`expired`), and lark-cli removes one when Lark refuses to
 * renew it (`removed`). Written by `/api/runtime/lark/signin-ended`, read back
 * by the inbox route and the notification email.
 */

export const LARK_SIGNIN_ENDED_KIND = "lark_signin_ended";

export type LarkSignInEndedReason = "expired" | "removed";

export type LarkSignInEndedPayload = {
  agentSlug: string;
  agentName: string;
  /** Lark's id for the person who was signed in; one notification per person. */
  userOpenId: string;
  /** The person's name as Lark gave it; empty when it didn't. */
  userName: string;
  reason: LarkSignInEndedReason;
};

/** A stored payload, or null when it's missing what the row needs. */
export function parseLarkSignInEndedPayload(raw: unknown): LarkSignInEndedPayload | null {
  if (!raw || typeof raw !== "object") return null;
  const p = raw as Record<string, unknown>;
  const agentSlug = typeof p.agentSlug === "string" && p.agentSlug ? p.agentSlug : null;
  const userOpenId = typeof p.userOpenId === "string" && p.userOpenId ? p.userOpenId : null;
  const reason = p.reason === "expired" || p.reason === "removed" ? p.reason : null;
  if (!agentSlug || !userOpenId || !reason) return null;
  return {
    agentSlug,
    agentName: typeof p.agentName === "string" && p.agentName ? p.agentName : agentSlug,
    userOpenId,
    userName: typeof p.userName === "string" ? p.userName : "",
    reason,
  };
}
