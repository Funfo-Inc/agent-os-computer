import { createHmac } from "node:crypto";

/**
 * Facebook Graph API client for the `facebook_*` tools: the agent posts on a
 * Facebook PAGE through the customer's OWN Meta developer app (the `facebook`
 * connection lane).
 *
 * Why a Page and never a person's profile: Meta has had no way for an app to
 * post to a personal profile since it switched off `publish_actions` in 2018,
 * and none for groups since the Groups API closed in 2024. Why the API and
 * never the website: Meta's terms forbid automating facebook.com, and accounts
 * caught doing it get restricted (docs/plans/social-media-talents.md).
 *
 * Why the customer's own app: one app of ours would need Meta's Business
 * Verification and App Review before anyone outside our team could connect,
 * and a Mac has no sign-in app of ours at all. On their own app the customer
 * has a role, and Meta's standard access covers the Pages of people with a
 * role on the app with no review (docs/plans/social-media-talents.md,
 * "Facebook: what shipped").
 *
 * Storage: the tenant's encrypted runtime secret store, PER AGENT only —
 * `FACEBOOK_APP_ID__<SLUG>`, `FACEBOOK_APP_SECRET__<SLUG>`,
 * `FACEBOOK_PAGE_ID__<SLUG>`, `FACEBOOK_PAGE_TOKEN__<SLUG>` (written by
 * src/lib/connections/facebook-auth.ts, which swaps the pasted Explorer token
 * for a Page token that doesn't expire). No agent-computer-wide fallback: the
 * Page token IS the Page the agent posts on. The values reach the server's
 * environment only; agent shell commands run with a bare env
 * (command-sandbox.ts), so only these tools can read them.
 */

/** One pinned Graph API version, the same one the control plane's connect check uses. */
export const FACEBOOK_GRAPH_VERSION = "v25.0";
export const FACEBOOK_GRAPH_BASE = `https://graph.facebook.com/${FACEBOOK_GRAPH_VERSION}`;
/** Video uploads go to Meta's video host. */
export const FACEBOOK_VIDEO_BASE = `https://graph-video.facebook.com/${FACEBOOK_GRAPH_VERSION}`;

export const FACEBOOK_SECRET_KEYS = {
  appId: "FACEBOOK_APP_ID",
  appSecret: "FACEBOOK_APP_SECRET",
  pageId: "FACEBOOK_PAGE_ID",
  pageToken: "FACEBOOK_PAGE_TOKEN",
} as const;

export type FacebookCredentials = {
  appId: string;
  appSecret: string;
  pageId: string;
  pageToken: string;
};

/**
 * The per-agent secret name — `<KEY>__<SLUG>`. MUST equal `agentScopedSecretKey`
 * in secrets.ts and `agentScopedRuntimeSecretKey` in the control plane (the
 * test pins them to the same string).
 */
export function facebookSecretName(baseKey: string, agentSlug: string): string {
  return `${baseKey}__${agentSlug
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")}`;
}

/** The calling agent's Page connection, or null when any part is missing. Pure over the env. */
export function pickFacebookCredentials(
  env: Record<string, string | undefined>,
  agentSlug: string | null,
): FacebookCredentials | null {
  if (!agentSlug) return null;
  const read = (key: string) => env[facebookSecretName(key, agentSlug)]?.trim() || "";
  const credentials: FacebookCredentials = {
    appId: read(FACEBOOK_SECRET_KEYS.appId),
    appSecret: read(FACEBOOK_SECRET_KEYS.appSecret),
    pageId: read(FACEBOOK_SECRET_KEYS.pageId),
    pageToken: read(FACEBOOK_SECRET_KEYS.pageToken),
  };
  return Object.values(credentials).every(Boolean) ? credentials : null;
}

/**
 * `appsecret_proof`: HMAC-SHA256 of the access token, keyed by the app secret.
 * Sent with every call, so the calls work whether or not the app has "Require
 * App Secret" switched on, and a leaked Page token alone can't be replayed
 * against an app that has.
 */
export function appSecretProof(accessToken: string, appSecret: string): string {
  return createHmac("sha256", appSecret).update(accessToken).digest("hex");
}

export class FacebookApiError extends Error {
  readonly status: number;
  readonly code: number | null;
  readonly subcode: number | null;
  readonly detail: string;
  constructor(status: number, message: string, detail: string, code: number | null = null, subcode: number | null = null) {
    super(message);
    this.name = "FacebookApiError";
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
// a fresh token, never the whole setup again (`facebook-setup`, step 6).
const RECONNECT =
  "The Meta app is still theirs, so this needs only a fresh token: the last step of the `facebook-setup` skill (Graph API Explorer → Generate Access Token), pasted into the Facebook card (`request_connection`, lane 'facebook') with the same App ID and App Secret. Don't walk them through making a new app.";

/**
 * Turn a Graph API error into one actionable sentence. Meta answers with
 * `{ error: { message, type, code, error_subcode, error_user_msg } }`; the
 * cases that need the PERSON to act (the token stopped working, a permission
 * is missing, the Page is restricted) say exactly where to fix it.
 */
export function describeFacebookError(status: number, body: unknown): FacebookApiError {
  const error = ((body && typeof body === "object" ? body : {}) as GraphErrorBody).error ?? {};
  const code = num(error.code);
  const subcode = num(error.error_subcode);
  const userMessage = [text(error.error_user_title), text(error.error_user_msg)].filter(Boolean).join(": ");
  const detail = [text(error.message), userMessage].filter(Boolean).join(" — ") || `HTTP ${status}`;
  const lower = detail.toLowerCase();
  const make = (message: string) => new FacebookApiError(status, message, detail, code, subcode);

  // 190: the token no longer works — the password changed, the person lost
  // their role on the Page, or the app was removed from their account.
  if (code === 190 || code === 102) {
    const why =
      subcode === 460
        ? "the Facebook password was changed"
        : subcode === 458
          ? "the app was removed from the Facebook account that connected it"
          : subcode === 463 || subcode === 467
            ? "the sign-in it was made from expired or was signed out"
            : "Facebook no longer accepts it";
    return make(`This agent's Facebook Page connection stopped working (${why}). ${RECONNECT}`);
  }
  // 10 and 200–299: a permission the token was never granted.
  if (code === 10 || (code !== null && code >= 200 && code <= 299)) {
    const named = /\b(pages_[a-z_]+|publish_video|business_management)\b/.exec(detail)?.[1];
    return make(
      `The Facebook app's sign-in doesn't include ${named ? `\`${named}\`` : "the permission this needs"}. Ask the owner to add it to the app's use case and to the token's permissions in the Graph API Explorer, generate a new token, and connect again on the Facebook card (\`request_connection\`, lane 'facebook'): steps 3 and 6 of the \`facebook-setup\` skill. (Facebook said: ${detail})`,
    );
  }
  if (code === 368 || lower.includes("temporarily blocked") || lower.includes("spam")) {
    return make(
      `Facebook is holding this Page back from doing that for now (it treats it as possible spam or a policy problem). Nothing went out. Don't retry the same thing; the Page's admin can check Facebook's notice in the Page's Professional dashboard. (Facebook said: ${detail})`,
    );
  }
  if (code === 506 || lower.includes("duplicate")) {
    return make("Facebook refused this as a duplicate of a post the Page already made. Change the wording before trying again.");
  }
  if (code === 4 || code === 17 || code === 32 || code === 613 || code === 80001 || status === 429) {
    return make("Facebook's rate limit for this Page or app is used up for now. Wait a while (often up to an hour) before trying again.");
  }
  if (code === 1 || code === 2) {
    return make(`Facebook had a temporary problem (${detail}). Try again in a few minutes — for a post, check \`facebook_posts\` first in case it went out.`);
  }
  if (code === 100) {
    return make(`Facebook refused the request as written: ${detail}`);
  }
  if (status === 404 || code === 803) {
    return make(`Facebook couldn't find that (it may have been deleted, or the id isn't one of this Page's): ${detail}`);
  }
  return make(`Facebook API error ${status}${code !== null ? ` (code ${code})` : ""}: ${detail}`);
}

export type FacebookRequest = {
  method: "GET" | "POST" | "DELETE";
  /** Path under the Graph API version, e.g. `/123/feed`. */
  path: string;
  query?: Record<string, string | number | undefined>;
  /** URL-encoded body fields (`attached_media[0]=…` style arrays are spelled out by the caller). */
  form?: Record<string, string>;
  /** A multipart body (photo and video uploads). */
  multipart?: FormData;
  /** `video` sends to graph-video.facebook.com (uploads). */
  host?: "graph" | "video";
  timeoutMs?: number;
};

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

const REQUEST_TIMEOUT_MS = 30_000;

/**
 * One Graph API call as the Page. Throws FacebookApiError on a non-2xx answer;
 * returns the parsed body otherwise. A POST is never retried here: a timeout
 * leaves the outcome unknown (the post may be live), so the caller checks
 * before trying again.
 */
export async function facebookRequest<T>(
  credentials: FacebookCredentials,
  request: FacebookRequest,
  fetchImpl: FetchLike = fetch,
): Promise<T> {
  const base = request.host === "video" ? FACEBOOK_VIDEO_BASE : FACEBOOK_GRAPH_BASE;
  const url = new URL(`${base}${request.path.startsWith("/") ? "" : "/"}${request.path}`);
  for (const [key, value] of Object.entries(request.query ?? {})) {
    if (value !== undefined && value !== "") url.searchParams.set(key, String(value));
  }
  const auth = {
    access_token: credentials.pageToken,
    appsecret_proof: appSecretProof(credentials.pageToken, credentials.appSecret),
  };
  let body: URLSearchParams | FormData | undefined;
  if (request.multipart) {
    for (const [key, value] of Object.entries(auth)) request.multipart.set(key, value);
    body = request.multipart;
  } else if (request.method === "POST") {
    body = new URLSearchParams({ ...(request.form ?? {}), ...auth });
  } else {
    for (const [key, value] of Object.entries(auth)) url.searchParams.set(key, value);
  }
  let response: Response;
  try {
    response = await fetchImpl(url.toString(), {
      method: request.method,
      body,
      signal: AbortSignal.timeout(request.timeoutMs ?? REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new FacebookApiError(
      0,
      request.method === "GET"
        ? `Couldn't reach Facebook (${reason}). Try again in a moment.`
        : `The request to Facebook didn't finish (${reason}), so it may or may not have gone through. Check the Page's recent posts with \`facebook_posts\` before trying again — never resend blindly.`,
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
    throw describeFacebookError(response.ok ? 400 : response.status, parsed);
  }
  return parsed as T;
}

// --- ids and links -------------------------------------------------------------

/**
 * A Page post id (`<page id>_<post id>`), or a bare object id (a photo, a
 * video, a comment), from what the agent passes. Facebook's own post URLs
 * mostly carry an opaque `pfbid…` token that the API doesn't take, so only
 * links that spell the numbers out are read: `…/posts/<n>`, `…/videos/<n>`,
 * `…?story_fbid=<n>&id=<page>`.
 */
export function parseFacebookObjectId(value: string, pageId?: string | null): string | null {
  const trimmed = value.trim();
  if (/^\d{1,25}(?:_\d{1,25})?$/.test(trimmed)) return trimmed;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (!/(^|\.)facebook\.com$/i.test(url.hostname) && !/(^|\.)fb\.com$/i.test(url.hostname)) return null;
  const story = url.searchParams.get("story_fbid");
  const owner = url.searchParams.get("id");
  if (story && /^\d+$/.test(story) && owner && /^\d+$/.test(owner)) return `${owner}_${story}`;
  const fbid = url.searchParams.get("fbid") ?? url.searchParams.get("v");
  if (fbid && /^\d+$/.test(fbid)) return fbid;
  const match = /\/(?:posts|videos|photos|reel)\/(?:[^/]+\/)?(\d{5,25})\/?$/.exec(url.pathname);
  if (!match?.[1]) return null;
  return /\/posts\//.test(url.pathname) && pageId ? `${pageId}_${match[1]}` : match[1];
}

/** A link to a Graph object Facebook redirects to the right place. */
export function facebookObjectUrl(id: string): string {
  return `https://www.facebook.com/${id}`;
}

/** Meta returns some permalinks relative to facebook.com. */
export function absoluteFacebookUrl(url: string | null | undefined): string | null {
  const value = url?.trim();
  if (!value) return null;
  if (/^https?:\/\//i.test(value)) return value;
  return `https://www.facebook.com${value.startsWith("/") ? "" : "/"}${value}`;
}

/** Facebook's limit on a post's text. */
export const FACEBOOK_MAX_MESSAGE_LENGTH = 63_206;
