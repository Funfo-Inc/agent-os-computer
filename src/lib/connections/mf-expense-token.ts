/**
 * Pure helpers for the per-agent `mf-expense` connection (Money Forward
 * クラウド経費, src/lib/serverless/mf-expense-oauth.ts): the scopes the agent
 * asks for, the pasted-key checks, the stored envelope, and how a stored row
 * reads as a connection status. No I/O, so the tests, the server and the card
 * share one definition.
 */

/** Cloud Expense's own host: OAuth (Doorkeeper) and the external API both live here. */
export const MF_EXPENSE_ORIGIN = "https://expense.moneyforward.com";

/** Where Cloud Expense sends the person back. Registered as the app's Redirect URI. */
export const MF_EXPENSE_CALLBACK_PATH = "/api/mf-expense/oauth/callback";

/**
 * The scopes the agent asks for. The person ticks exactly these when they
 * register the app in Cloud Expense; asking for one the app doesn't allow
 * fails the sign-in with `invalid_scope`.
 *
 * - `user_setting:write`: who the signed-in person is in each office (and the
 *   office list itself).
 * - `transaction:write`: their own expense lines (経費明細) and receipt upload.
 * - `report:write`: their own reports, and approving / sending back the ones
 *   waiting for them.
 * - `office_setting:write`: masters (経費科目, 税区分, 部門, プロジェクト),
 *   office-wide lines, reports and journals, and the approval queue. Cloud
 *   Expense still checks the person's own role on every call, so a member
 *   without administrator rights gets a refusal there, not more access.
 *
 * Not asked: `account:write` (linked bank and card services) and
 * `public_resource:read` — no tool uses them.
 */
export const MF_EXPENSE_SCOPES = [
  "office_setting:write",
  "user_setting:write",
  "transaction:write",
  "report:write",
] as const;

/** Refresh the access token this far ahead of its expiry. */
export const MF_EXPENSE_REFRESH_SKEW_MS = 5 * 60_000;

/** What the control plane keeps (encrypted) for one agent's Cloud Expense connection. */
export type MfExpenseStored = {
  /** The customer's own Cloud Expense API app. */
  client_id: string;
  client_secret: string;
  /** In-flight sign-in nonce (cleared once the callback lands). */
  oauth_state?: string;
  access_token?: string;
  refresh_token?: string;
  /** Seconds the access token lasts, from `tokens_issued_at`. */
  expires_in?: number;
  /** Epoch ms when the current access token was issued. */
  tokens_issued_at?: number;
  /** Scopes Cloud Expense granted, as it reported them. */
  scope?: string;
  /** The signed-in member's name in the first office (identity line). */
  member_name?: string | null;
  /** First office's name, and how many offices the person belongs to. */
  office_name?: string | null;
  office_count?: number;
};

const CLIENT_KEY_RE = /^[A-Za-z0-9._~+/=-]{8,200}$/;

/** Null when the pasted client id + secret look usable; otherwise what's wrong. */
export function mfExpenseClientProblem(clientId: string, clientSecret: string): string | null {
  if (!clientId || !clientSecret) {
    return "Paste both the Client ID and the Client Secret of the app you registered in Cloud Expense.";
  }
  if (!CLIENT_KEY_RE.test(clientId)) {
    return "That doesn't look like a Cloud Expense Client ID — copy it again from the app's page (個人設定 → API連携), without spaces.";
  }
  if (!CLIENT_KEY_RE.test(clientSecret)) {
    return "That doesn't look like a Cloud Expense Client Secret — copy it again from the app's page (個人設定 → API連携), without spaces.";
  }
  if (clientId === clientSecret) {
    return "The Client ID and the Client Secret are the same — paste each from its own field on the app's page.";
  }
  return null;
}

/** "abcd…wxyz" — enough to recognize which app is saved, never the whole id. */
export function mfExpenseClientHint(clientId: string | null | undefined): string | null {
  const id = clientId?.trim();
  if (!id) return null;
  return id.length <= 10 ? `${id.slice(0, 2)}…` : `${id.slice(0, 4)}…${id.slice(-4)}`;
}

/** Scopes the agent needs that the grant is missing (empty when all are there). */
export function mfExpenseMissingScopes(granted: string | null | undefined): string[] {
  const have = new Set((granted ?? "").split(/[\s,]+/).filter(Boolean));
  // Doorkeeper omits `scope` from the token response when it equals the
  // request; treat an empty report as "what we asked for".
  if (have.size === 0) return [];
  return MF_EXPENSE_SCOPES.filter((scope) => !have.has(scope));
}

/** The identity line: "Mei Tanaka · 株式会社サンプル (+1 more)". */
export function mfExpenseIdentity(stored: Partial<MfExpenseStored>): string | null {
  const office =
    stored.office_name?.trim() && (stored.office_count ?? 1) > 1
      ? `${stored.office_name.trim()} (+${(stored.office_count ?? 1) - 1})`
      : stored.office_name?.trim() || null;
  const parts = [stored.member_name?.trim() || null, office].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}

/**
 * Explain an `error` Cloud Expense put on the callback URL. `invalid_scope`
 * is the common one: the app was registered without one of the permissions.
 */
export function mfExpenseAuthorizeError(error: string, description?: string | null): string {
  if (error === "invalid_scope") {
    return `The app registered in Cloud Expense doesn't allow every permission this agent asks for. Open the app under 個人設定 → API連携, tick ${MF_EXPENSE_SCOPES.join(", ")}, save, and sign in again.`;
  }
  if (error === "access_denied") return "The sign-in was cancelled on Money Forward's screen.";
  if (error === "invalid_client" || error === "unauthorized_client") {
    return "Cloud Expense didn't recognize the app. Check the Client ID, or register the app again.";
  }
  if (error === "invalid_redirect_uri" || /redirect/i.test(description ?? "")) {
    return "The app's Redirect URI in Cloud Expense doesn't match. Copy the Redirect URI shown on the card into the app's settings exactly, then sign in again.";
  }
  return description ? `${error}: ${description}` : error;
}

export type MfExpenseConnectionView = {
  status: "disconnected" | "pending" | "active" | "error";
  accountEmail: string | null;
  error: string | null;
  /** The app's keys are saved, so the card can offer "Sign in" without a re-paste. */
  hasClient: boolean;
  clientIdHint: string | null;
};

/** How a stored connection reads right now (no call to Money Forward). */
export function mfExpenseConnectionView(
  row: {
    status: "pending" | "active" | "error" | null;
    error: string | null;
    stored: Partial<MfExpenseStored>;
  } | null,
): MfExpenseConnectionView {
  if (!row) {
    return { status: "disconnected", accountEmail: null, error: null, hasClient: false, clientIdHint: null };
  }
  const hasClient = Boolean(row.stored.client_id && row.stored.client_secret);
  const signedIn = Boolean(row.stored.refresh_token);
  const status = row.status ?? "pending";
  return {
    // Keys without a finished sign-in read as pending even if a stale row says active.
    status: status === "active" && !signedIn ? "pending" : status,
    accountEmail: signedIn ? mfExpenseIdentity(row.stored) : null,
    error: row.error,
    hasClient,
    clientIdHint: mfExpenseClientHint(row.stored.client_id),
  };
}
