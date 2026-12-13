/**
 * Pure helpers for the per-agent `linkedin` connection (src/lib/serverless/
 * linkedin-oauth.ts): the fixed scope list, the granted-scope check, and how a
 * stored token reads as a connection status. No I/O, so the tests and the
 * server share one definition.
 */

/**
 * The scopes the Agent OS LinkedIn app asks for — the two self-serve products:
 * Sign In with LinkedIn using OpenID Connect (`openid profile email`) and
 * Share on LinkedIn (`w_member_social`, post as the member).
 *
 * FIXED ON PURPOSE: when an app asks a member for a different scope set,
 * LinkedIn invalidates every token that member granted it before — changing
 * this list would sign out every connected agent at their next reconnect,
 * and its tokens immediately.
 */
export const LINKEDIN_SCOPES = ["openid", "profile", "email", "w_member_social"] as const;

/** Days before expiry when the card and the tools start asking for a reconnect. */
export const LINKEDIN_EXPIRY_WARNING_DAYS = 7;

const DAY_MS = 86_400_000;

/** What the control plane keeps (encrypted) for one agent's LinkedIn connection. */
export type LinkedinStoredToken = {
  access_token: string;
  /** Epoch ms when LinkedIn stops accepting the token (issued for 60 days, no refresh). */
  expires_at: number;
  /** The scopes LinkedIn actually granted, as it reported them. */
  scope: string;
  /** OpenID `sub` — the member's app-scoped id; the post author is `urn:li:person:<sub>`. */
  sub: string;
  name: string | null;
  email: string | null;
  /** The app that issued the token — tokens and person ids only work with it. */
  client_id: string;
};

/**
 * Null when the token can post; otherwise why not. LinkedIn may issue a token
 * WITHOUT a scope the app lacks rather than fail the sign-in, so the granted
 * list is checked instead of trusted.
 */
export function linkedinScopeProblem(granted: string): string | null {
  const scopes = new Set(granted.split(/[\s,]+/).filter(Boolean));
  if (!scopes.has("w_member_social")) {
    return "LinkedIn signed you in but didn't grant permission to post (w_member_social). The Agent OS LinkedIn app needs the \"Share on LinkedIn\" product.";
  }
  if (!scopes.has("openid")) {
    return "LinkedIn signed you in but didn't say who you are (openid). The Agent OS LinkedIn app needs the \"Sign In with LinkedIn using OpenID Connect\" product.";
  }
  return null;
}

export type LinkedinConnectionView = {
  status: "disconnected" | "pending" | "active" | "error";
  accountEmail: string | null;
  error: string | null;
  expiresAt: string | null;
};

export const LINKEDIN_EXPIRED_ERROR =
  "The LinkedIn sign-in expired — LinkedIn signs connected apps out after 60 days. Reconnect to keep posting.";

/** The identity line: "Mei Tanaka · mei@example.com", or whichever half exists. */
export function linkedinIdentity(token: Partial<LinkedinStoredToken>): string | null {
  const parts = [token.name, token.email].map((part) => part?.trim()).filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}

/**
 * How a stored connection reads right now. An active row whose token has
 * passed its expiry is an error (reconnect) — decided from the stored expiry,
 * so no call to LinkedIn is needed to show it.
 */
export function linkedinConnectionView(
  row: {
    status: "pending" | "active" | "error" | null;
    error: string | null;
    token: Partial<LinkedinStoredToken>;
  },
  now: number,
): LinkedinConnectionView {
  const status = row.status ?? "pending";
  const expiresAt =
    typeof row.token.expires_at === "number" ? new Date(row.token.expires_at).toISOString() : null;
  const accountEmail = linkedinIdentity(row.token);
  if (status === "active" && typeof row.token.expires_at === "number" && row.token.expires_at <= now) {
    return { status: "error", accountEmail, error: LINKEDIN_EXPIRED_ERROR, expiresAt };
  }
  return { status, accountEmail, error: row.error, expiresAt: status === "active" ? expiresAt : null };
}

/** Whole days left on a token (0 on its last day); null when unknown. */
export function linkedinDaysLeft(expiresAtMs: number | null | undefined, now: number): number | null {
  if (typeof expiresAtMs !== "number") return null;
  return Math.max(0, Math.floor((expiresAtMs - now) / DAY_MS));
}
