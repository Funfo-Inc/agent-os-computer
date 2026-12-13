/**
 * Instagram API client for the `instagram_*` tools: the agent posts on, and
 * reads the comments and messages of, an Instagram PROFESSIONAL account
 * (Business or Creator) through the customer's OWN Meta developer app, on the
 * "Instagram API with Instagram Login" (graph.instagram.com). The `instagram`
 * connection lane.
 *
 * Why Instagram Login and not the Facebook-Page route Fiona uses: it needs no
 * Facebook Page (many shops have Instagram and no Page), and the token comes
 * from one "Generate token" button in Meta's App Dashboard. What it costs: the
 * token lasts 60 days (instagram-token.ts renews it), and Instagram Login has
 * no way to delete a post (docs/plans/social-media-talents.md, "Instagram").
 *
 * Why the customer's own app: one app of ours would need Meta's Business
 * Verification and App Review before anyone outside our team could connect.
 * On their own app the customer has a role, and Meta's standard access covers
 * the accounts of people with a role on the app with no review.
 *
 * Storage: the tenant's encrypted runtime secret store, PER AGENT only —
 * `INSTAGRAM_USER_ID__<SLUG>` and `INSTAGRAM_TOKEN__<SLUG>` (written by
 * src/lib/connections/instagram-auth.ts on connect, the token renewed in place
 * by instagram-token.ts). No agent-computer-wide fallback: the token IS the
 * account the agent posts as. The values reach the server's environment only;
 * agent shell commands run with a bare env (command-sandbox.ts).
 */

/** One pinned API version, the same one the control plane's connect check uses. */
export const INSTAGRAM_GRAPH_VERSION = "v25.0";
export const INSTAGRAM_GRAPH_HOST = "https://graph.instagram.com";
export const INSTAGRAM_GRAPH_BASE = `${INSTAGRAM_GRAPH_HOST}/${INSTAGRAM_GRAPH_VERSION}`;

export const INSTAGRAM_SECRET_KEYS = {
  userId: "INSTAGRAM_USER_ID",
  token: "INSTAGRAM_TOKEN",
} as const;

export type InstagramCredentials = {
  /** The professional account's id (`user_id` from /me), used in every path. */
  userId: string;
  token: string;
};

/**
 * The per-agent secret name — `<KEY>__<SLUG>`. MUST equal `agentScopedSecretKey`
 * in secrets.ts and `agentScopedRuntimeSecretKey` in the control plane (the
 * test pins them to the same string).
 */
export function instagramSecretName(baseKey: string, agentSlug: string): string {
  return `${baseKey}__${agentSlug
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")}`;
}

/** The calling agent's Instagram connection, or null when any part is missing. Pure over the env. */
export function pickInstagramCredentials(
  env: Record<string, string | undefined>,
  agentSlug: string | null,
): InstagramCredentials | null {
  if (!agentSlug) return null;
  const read = (key: string) => env[instagramSecretName(key, agentSlug)]?.trim() || "";
  const credentials: InstagramCredentials = {
    userId: read(INSTAGRAM_SECRET_KEYS.userId),
    token: read(INSTAGRAM_SECRET_KEYS.token),
  };
  return credentials.userId && credentials.token ? credentials : null;
}

export class InstagramApiError extends Error {
  readonly status: number;
  readonly code: number | null;
  readonly subcode: number | null;
  readonly detail: string;
  constructor(status: number, message: string, detail: string, code: number | null = null, subcode: number | null = null) {
    super(message);
    this.name = "InstagramApiError";
    this.status = status;
    this.code = code;
    this.subcode = subcode;
    this.detail = detail;
  }
}

type GraphErrorBody = {
  error?: {
    message?: unknown;
    type?: unknown;
    code?: unknown;
    error_subcode?: unknown;
    error_user_title?: unknown;
    error_user_msg?: unknown;
  };
};

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

// A connection that worked: the Meta app is still the person's, so the fix is
// a fresh token, never the whole setup again (`instagram-setup`, the token step).
const RECONNECT =
  "The Meta app is still theirs, so this needs only a fresh token: the token step of the `instagram-setup` skill (App Dashboard → Instagram → API setup with Instagram business login → Generate token), pasted into the Instagram card (`request_connection`, lane 'instagram'). Don't walk them through making a new app.";

/**
 * Turn an Instagram API error into one actionable sentence. Meta answers with
 * `{ error: { message, type, code, error_subcode, error_user_msg } }`; the
 * cases that need the PERSON to act (the token stopped working, a permission
 * is missing, messages are switched off) say exactly where to fix it.
 */
export function describeInstagramError(status: number, body: unknown): InstagramApiError {
  const error = ((body && typeof body === "object" ? body : {}) as GraphErrorBody).error ?? {};
  const code = num(error.code);
  const subcode = num(error.error_subcode);
  const userMessage = [text(error.error_user_title), text(error.error_user_msg)].filter(Boolean).join(": ");
  const detail = [text(error.message), userMessage].filter(Boolean).join(" — ") || `HTTP ${status}`;
  const lower = detail.toLowerCase();
  const make = (message: string) => new InstagramApiError(status, message, detail, code, subcode);

  // 190: the token no longer works — it expired (60 days without renewal),
  // the password changed, or the app was removed from the account.
  if (code === 190 || code === 102) {
    const why =
      subcode === 463 || lower.includes("expired")
        ? "the token expired: it lasts 60 days and renews itself only while the agent is used"
        : subcode === 460
          ? "the Instagram password was changed"
          : subcode === 458
            ? "the app was removed from the Instagram account"
            : "Instagram no longer accepts it";
    return make(`This agent's Instagram connection stopped working (${why}). ${RECONNECT}`);
  }
  // Messages: the reply window closed, the person can't be messaged, or the
  // account hasn't allowed apps to read its messages.
  if (subcode === 2534022 || lower.includes("outside of allowed window") || lower.includes("outside the allowed window")) {
    return make(
      "Instagram only lets a business answer within 24 hours of the person's last message, and that window has closed. Nothing was sent. Tell the person: they can answer in the Instagram app, or wait until the customer writes again.",
    );
  }
  if (subcode === 2534014 || lower.includes("no matching user") || lower.includes("user not found")) {
    return make("Instagram couldn't find that person to message. Use the id from `instagram_messages` (the `with.id` of the conversation), not their @username.");
  }
  if (lower.includes("access to messages") || lower.includes("connected tools") || subcode === 2534025) {
    return make(
      "The Instagram account doesn't let apps read or answer its messages yet. In the Instagram app: Settings → Messages and story replies → Message controls → Connected tools → turn on Allow access to messages (step 4 of the `instagram-setup` skill).",
    );
  }
  // 10 and 200–299: a permission the token was never granted.
  if (code === 10 || (code !== null && code >= 200 && code <= 299)) {
    const named = /\b(instagram_business_[a-z_]+|instagram_[a-z_]+)\b/.exec(detail)?.[1];
    return make(
      `The Instagram app's token doesn't include ${named ? `\`${named}\`` : "the permission this needs"}. Ask the owner to add it in the app's Instagram use case (Permissions), generate a new token and connect again on the Instagram card (\`request_connection\`, lane 'instagram'): the permissions and token steps of the \`instagram-setup\` skill. If it already is there, the account may need Meta's App Review for this with someone who has no role on the app. (Instagram said: ${detail})`,
    );
  }
  if (subcode === 2207042 || lower.includes("publishing limit") || lower.includes("maximum number of posts")) {
    return make(
      "This Instagram account has used up its posts through the API for the last 24 hours (Instagram allows up to 100). Nothing was published. Try again later; `instagram_account` shows how many are left.",
    );
  }
  if (code === 368 || lower.includes("temporarily blocked") || lower.includes("spam")) {
    return make(
      `Instagram is holding this account back from doing that for now (it treats it as possible spam or a policy problem). Nothing went out. Don't retry the same thing; the account's owner can check Instagram's notice in the app. (Instagram said: ${detail})`,
    );
  }
  if (code === 4 || code === 17 || code === 32 || code === 613 || code === 80002 || status === 429) {
    return make("Instagram's rate limit for this account or app is used up for now. Wait a while (often up to an hour) before trying again.");
  }
  if (subcode === 2207004 || subcode === 2207009 || lower.includes("aspect ratio")) {
    return make(
      `Instagram refused the picture's shape or size: feed photos must be between 4:5 (portrait) and 1.91:1 (landscape). Crop it, or post it as a story. (Instagram said: ${detail})`,
    );
  }
  if (subcode === 2207026 || subcode === 2207052 || lower.includes("video format") || lower.includes("media type")) {
    return make(
      `Instagram couldn't use the video as it is. Reels want an MP4 or MOV with H.264 video and AAC sound, 3 seconds to 15 minutes. Convert it (ffmpeg) and try again. (Instagram said: ${detail})`,
    );
  }
  if (code === 1 || code === 2 || code === -1) {
    return make(`Instagram had a temporary problem (${detail}). Try again in a few minutes — for a post, check \`instagram_posts\` first in case it went out.`);
  }
  if (code === 100) {
    return make(`Instagram refused the request as written: ${detail}`);
  }
  if (status === 404 || code === 803) {
    return make(`Instagram couldn't find that (it may have been deleted, or the id isn't one of this account's): ${detail}`);
  }
  return make(`Instagram API error ${status}${code !== null ? ` (code ${code})` : ""}: ${detail}`);
}

export type InstagramRequest = {
  method: "GET" | "POST" | "DELETE";
  /** Path under the API version, e.g. `/me/media`. */
  path: string;
  query?: Record<string, string | number | boolean | undefined>;
  /** URL-encoded body fields. */
  form?: Record<string, string>;
  /** A JSON body (the messaging endpoints). */
  json?: unknown;
  timeoutMs?: number;
};

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

const REQUEST_TIMEOUT_MS = 30_000;

/**
 * One API call as the account. Throws InstagramApiError on a non-2xx answer;
 * returns the parsed body otherwise. A POST is never retried here: a timeout
 * leaves the outcome unknown (the post or reply may be live), so the caller
 * checks before trying again.
 */
export async function instagramRequest<T>(
  credentials: InstagramCredentials,
  request: InstagramRequest,
  fetchImpl: FetchLike = fetch,
): Promise<T> {
  const url = new URL(`${INSTAGRAM_GRAPH_BASE}${request.path.startsWith("/") ? "" : "/"}${request.path}`);
  for (const [key, value] of Object.entries(request.query ?? {})) {
    if (value !== undefined && value !== "") url.searchParams.set(key, String(value));
  }
  url.searchParams.set("access_token", credentials.token);
  let body: URLSearchParams | string | undefined;
  const headers: Record<string, string> = {};
  if (request.json !== undefined) {
    body = JSON.stringify(request.json);
    headers["Content-Type"] = "application/json";
  } else if (request.method === "POST" && request.form) {
    body = new URLSearchParams(request.form);
  }
  let response: Response;
  try {
    response = await fetchImpl(url.toString(), {
      method: request.method,
      body,
      headers,
      signal: AbortSignal.timeout(request.timeoutMs ?? REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new InstagramApiError(
      0,
      request.method === "GET"
        ? `Couldn't reach Instagram (${reason}). Try again in a moment.`
        : `The request to Instagram didn't finish (${reason}), so it may or may not have gone through. Check \`instagram_posts\` (for a post) or \`instagram_comments\` / \`instagram_messages\` (for a reply) before trying again — never resend blindly.`,
      reason,
    );
  }
  const raw = await response.text();
  let parsed: unknown = null;
  if (raw) {
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = { error: { message: raw.slice(0, 300) } };
    }
  }
  if (!response.ok || (parsed && typeof parsed === "object" && "error" in parsed && (parsed as GraphErrorBody).error)) {
    throw describeInstagramError(response.ok ? 400 : response.status, parsed);
  }
  return parsed as T;
}

// --- ids and links -------------------------------------------------------------

/**
 * A media, comment or container id from what the agent passes. Instagram's
 * own post links (`/p/<shortcode>/`, `/reel/<shortcode>/`) carry a shortcode
 * the API doesn't take, so those are refused with a pointer to
 * `instagram_posts`, which returns the ids.
 */
export function parseInstagramId(value: string): string | null {
  const trimmed = value.trim();
  return /^\d{5,30}$/.test(trimmed) ? trimmed : null;
}

export function instagramProfileUrl(username: string): string {
  return `https://www.instagram.com/${encodeURIComponent(username)}/`;
}

/** Instagram's limit on a caption. */
export const INSTAGRAM_MAX_CAPTION_LENGTH = 2_200;
/** Hashtags per caption. */
export const INSTAGRAM_MAX_HASHTAGS = 30;
/** A comment reply's limit. */
export const INSTAGRAM_MAX_COMMENT_LENGTH = 2_200;
/** A direct message's text limit. */
export const INSTAGRAM_MAX_MESSAGE_LENGTH = 1_000;
