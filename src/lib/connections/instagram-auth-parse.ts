/**
 * Pure helpers for the `instagram` connection lane: pasted-token parsing and
 * the connect-time check. Split out of `instagram-auth.ts` (which is
 * `server-only`) so they are unit-testable.
 *
 * The customer makes their OWN Meta app (developers.facebook.com, the
 * Instagram use case, "API setup with Instagram business login"), adds their
 * Instagram professional account to it, and presses Generate token. That one
 * token is all they paste: it is long-lived (60 days), it names the account,
 * and the agent computer renews it while the agent is used
 * (apps/mastra-runtime/src/tools/instagram-token.ts). No App ID or App Secret:
 * nothing on the Instagram Login route needs them once the token exists.
 *
 * Connect then:
 *
 * 1. reads the account with the token (`/me`): is the token good, and is the
 *    account a professional one (Business or Creator);
 * 2. checks it may publish (`content_publishing_limit`, which needs
 *    `instagram_business_content_publish`): posting is the agent's job, so a
 *    token without it is refused with the step that adds it;
 * 3. checks, best-effort, whether it may read comments and messages, for the
 *    card's lines (a failure there never blocks the connect).
 *
 * Only the token and the account id are stored. The runtime reads them in
 * apps/mastra-runtime/src/tools/instagram-api.ts.
 */

/** The API version the runtime's `instagram_*` tools pin too (instagram-api.ts). */
export const INSTAGRAM_GRAPH_BASE = "https://graph.instagram.com/v25.0";

/** How long a token from the App Dashboard, or a renewed one, lasts. */
export const INSTAGRAM_TOKEN_LIFETIME_MS = 60 * 24 * 60 * 60 * 1000;

export type InstagramTokenParse = { ok: true; token: string } | { ok: false; error: string };

/** Tolerate how a token arrives from a terminal or an env file: quotes, a `NAME=` prefix, "Bearer ". */
function clean(raw: unknown): string {
  let value = typeof raw === "string" ? raw.trim() : "";
  value = value.replace(/^(?:export\s+)?[A-Z][A-Z0-9_]*\s*[=:]\s*/, "").trim();
  value = value.replace(/^bearer\s+/i, "").trim();
  value = value.replace(/^["'`]|["'`]$/g, "").trim();
  return value;
}

/**
 * Accept the pasted token, or say what's wrong with it. The shape checks stay
 * permissive (Meta's formats are Meta's to change), except where a common
 * mix-up is recognizable: an app token (`<app id>|<secret>`), or a Facebook
 * token from the Graph API Explorer (`EAA…`), which graph.instagram.com
 * doesn't take.
 */
export function parseInstagramToken(raw: unknown): InstagramTokenParse {
  const token = clean(raw);
  if (!token) return { ok: false, error: "The access token is missing." };
  if (token.includes("|")) {
    return {
      ok: false,
      error:
        "That's an app token (App ID|secret). Agent OS needs the token for your Instagram account: on the app's Instagram API setup page, press Generate token next to the account and copy what it shows.",
    };
  }
  if (/^EAA/.test(token)) {
    return {
      ok: false,
      error:
        "That's a Facebook token (from the Graph API Explorer), which Instagram's API doesn't take. Use Generate token on the app's \"API setup with Instagram business login\" page instead; that token usually starts with IG.",
    };
  }
  if (/\s/.test(token) || !/^[A-Za-z0-9_.-]{40,1200}$/.test(token)) {
    return {
      ok: false,
      error:
        "That doesn't look like an Instagram access token (a long string that usually starts with IG). Copy the whole token Meta shows after Generate token, with no spaces.",
    };
  }
  return { ok: true, token };
}

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export type InstagramAccountType = "BUSINESS" | "MEDIA_CREATOR";

export type InstagramConnectResult =
  | {
      ok: true;
      account: { userId: string; username: string; name: string | null; accountType: InstagramAccountType };
      token: string;
      /** Whether the token may read and answer comments; null when the account has no comments to try. */
      commentsAccess: boolean | null;
      /** Whether the token may read and answer direct messages. */
      messagesAccess: boolean | null;
    }
  | { ok: false; status: 422 | 502; error: string };

type GraphError = { error?: { message?: string; code?: number; error_subcode?: number } };

type Answer<T> = { ok: true; status: number; body: T & GraphError } | { ok: false };

const UNREACHABLE = { ok: false, status: 502, error: "Couldn't reach Instagram to check the token. Try again in a moment." } as const;

async function graphGet<T>(
  path: string,
  query: Record<string, string>,
  token: string,
  fetchImpl: FetchLike,
): Promise<Answer<T>> {
  const url = new URL(`${INSTAGRAM_GRAPH_BASE}${path}`);
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
  url.searchParams.set("access_token", token);
  try {
    const response = await fetchImpl(url.toString(), { method: "GET", signal: AbortSignal.timeout(15_000) });
    const body = (await response.json().catch(() => ({}))) as T & GraphError;
    return { ok: true, status: response.status, body };
  } catch {
    return { ok: false };
  }
}

function graphMessage(body: GraphError | null | undefined): string {
  return body?.error?.message?.trim() || "";
}

/** A permission the token lacks (Meta's 10 and 200–299), as opposed to anything else going wrong. */
function isPermissionError(body: GraphError): boolean {
  const code = body.error?.code;
  return code === 10 || code === 3 || (typeof code === "number" && code >= 200 && code <= 299);
}

/** Check the pasted token with Instagram and come back with what to store, or the step the person has to take. */
export async function connectInstagramAccount(token: string, fetchImpl: FetchLike = fetch): Promise<InstagramConnectResult> {
  // 1. Whose token is this?
  const me = await graphGet<{ user_id?: string | number; username?: string; name?: string; account_type?: string }>(
    "/me",
    { fields: "user_id,username,name,account_type" },
    token,
    fetchImpl,
  );
  if (!me.ok) return UNREACHABLE;
  if (me.body.error || !me.body.username) {
    const message = graphMessage(me.body);
    if (me.body.error?.code === 190 || /access token|session|parse/i.test(message)) {
      return {
        ok: false,
        status: 422,
        error:
          "Instagram didn't accept that token. Copy the whole token straight after Generate token (Meta shows it only once), or press Generate token again and paste the new one.",
      };
    }
    return { ok: false, status: 422, error: `Instagram refused the check${message ? `: ${message}` : ` (${me.status})`}.` };
  }
  const accountType = (me.body.account_type ?? "").toUpperCase();
  if (accountType !== "BUSINESS" && accountType !== "MEDIA_CREATOR") {
    return {
      ok: false,
      status: 422,
      error:
        "That Instagram account isn't a professional account. In the Instagram app: Settings → Account type and tools → Switch to professional account (Business or Creator, free), then generate the token again.",
    };
  }
  const userId = me.body.user_id !== undefined ? String(me.body.user_id) : "";
  if (!/^\d{5,30}$/.test(userId)) {
    return { ok: false, status: 422, error: "Instagram didn't say which account the token belongs to. Generate the token again." };
  }

  // 2. May it publish?
  const limit = await graphGet<{ data?: unknown[] }>(
    `/${userId}/content_publishing_limit`,
    { fields: "quota_usage" },
    token,
    fetchImpl,
  );
  if (!limit.ok) return UNREACHABLE;
  if (limit.body.error) {
    if (isPermissionError(limit.body)) {
      return {
        ok: false,
        status: 422,
        error:
          "The token can't publish posts: the app's Instagram use case is missing `instagram_business_content_publish`. Add it under the use case's Permissions, press Generate token again, and paste the new token.",
      };
    }
    return { ok: false, status: 422, error: `Instagram refused the posting check: ${graphMessage(limit.body) || limit.status}.` };
  }

  // 3. Comments and messages, best-effort: they shape the card's lines only.
  let commentsAccess: boolean | null = null;
  const media = await graphGet<{ data?: Array<{ id?: string; comments_count?: number }> }>(
    `/${userId}/media`,
    { fields: "id,comments_count", limit: "10" },
    token,
    fetchImpl,
  );
  const withComments = media.ok ? (media.body.data ?? []).find((item) => item.id && (item.comments_count ?? 0) > 0) : undefined;
  if (withComments?.id) {
    const comments = await graphGet<{ data?: unknown[] }>(`/${withComments.id}/comments`, { limit: "1" }, token, fetchImpl);
    if (comments.ok) commentsAccess = comments.body.error ? (isPermissionError(comments.body) ? false : null) : true;
  }
  let messagesAccess: boolean | null = null;
  const conversations = await graphGet<{ data?: unknown[] }>(
    "/me/conversations",
    { platform: "instagram", limit: "1" },
    token,
    fetchImpl,
  );
  if (conversations.ok) {
    messagesAccess = conversations.body.error ? false : true;
  }

  return {
    ok: true,
    account: { userId, username: me.body.username, name: me.body.name?.trim() || null, accountType },
    token,
    commentsAccess,
    messagesAccess,
  };
}

/**
 * The audit stamp the connect puts on the stored values' `source`:
 * `instagram-lane:<connected by>:<account id>:<access>:<account type>:<url-encoded username>`,
 * where `<access>` is `posts`, then `+comments` / `+nocomments` and
 * `+messages` / `+nomessages` when the connect could tell. The runtime only
 * ever returns MASKED values, so the stamp is where the card's "Posting as
 * @…" line comes from.
 */
export function instagramSourceStamp(
  connectedBy: string,
  account: { userId: string; username: string; accountType: InstagramAccountType },
  access: { commentsAccess: boolean | null; messagesAccess: boolean | null },
): string {
  const flag = (name: string, value: boolean | null) => (value === null ? null : value ? name : `no${name}`);
  const scopes = ["posts", flag("comments", access.commentsAccess), flag("messages", access.messagesAccess)]
    .filter(Boolean)
    .join("+");
  return ["instagram-lane", connectedBy, account.userId, scopes, account.accountType, encodeURIComponent(account.username)].join(":");
}

export type InstagramStamp = {
  userId: string;
  username: string;
  accountType: InstagramAccountType;
  commentsAccess: boolean | null;
  messagesAccess: boolean | null;
};

export function instagramAccountFromSource(source: string | null | undefined): InstagramStamp | null {
  const match = /^instagram-lane:[^:]*:(\d+):([a-z+]+):(BUSINESS|MEDIA_CREATOR):(.*)$/.exec(source ?? "");
  if (!match) return null;
  let username = match[4] ?? "";
  try {
    username = decodeURIComponent(username);
  } catch {
    // Keep the raw text if it was cut mid-escape.
  }
  const access = new Set(match[2]!.split("+"));
  const tri = (name: string) => (access.has(name) ? true : access.has(`no${name}`) ? false : null);
  return {
    userId: match[1]!,
    username,
    accountType: match[3] as InstagramAccountType,
    commentsAccess: tri("comments"),
    messagesAccess: tri("messages"),
  };
}

/**
 * When the stored token runs out: the runtime stamps a renewal with its new
 * expiry (`instagram-renewed:<ISO time>`); a token as connected lasts 60 days
 * from when it was stored.
 */
export function instagramTokenExpiry(source: string | null | undefined, updatedAt: string | null | undefined): string | null {
  const renewed = /^instagram-renewed:(.+)$/.exec(source ?? "")?.[1];
  if (renewed && Number.isFinite(Date.parse(renewed))) return new Date(Date.parse(renewed)).toISOString();
  const stored = updatedAt ? Date.parse(updatedAt) : Number.NaN;
  return Number.isFinite(stored) ? new Date(stored + INSTAGRAM_TOKEN_LIFETIME_MS).toISOString() : null;
}
