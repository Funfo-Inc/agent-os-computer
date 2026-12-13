/**
 * TikTok's official developer API, as the TikTok tools use it (tiktok.ts).
 *
 * Only the official API (developers.tiktok.com): never the website or the
 * app, whose automation TikTok's terms forbid. What it offers a normal
 * account is narrow, and this file is exactly that much:
 *
 *   Display API          the account's profile and counts, its PUBLIC videos
 *   Content Posting API  post a video (Direct Post), or send one to the
 *                        person's TikTok inbox to finish there (Upload)
 *
 * There is no way to read or answer comments, to message, or to edit or
 * delete a post. Every call returns `{ data, error: { code, message, log_id } }`
 * and `code: "ok"` on success, including on some HTTP 200 failures.
 */
import { createHash } from "node:crypto";

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export type TiktokAuth = {
  accessToken: string;
  openId: string;
  username: string | null;
  displayName: string | null;
};

export const TIKTOK_API = "https://open.tiktokapis.com";

/** A caption carries #hashtags and @mentions; TikTok counts UTF-16 units. */
export const TIKTOK_MAX_CAPTION_UNITS = 2200;
export const TIKTOK_MAX_VIDEO_BYTES = 4 * 1024 ** 3;
export const TIKTOK_MIN_SIDE = 360;
export const TIKTOK_MAX_SIDE = 4096;
export const TIKTOK_MIN_FPS = 23;
export const TIKTOK_MAX_FPS = 60;
/** The API's own ceiling; each account's real limit comes from creator info. */
export const TIKTOK_API_MAX_SECONDS = 600;

export const TIKTOK_VIDEO_TYPES: Record<string, string> = {
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
};

export class TiktokApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly logId: string | null;
  /** Only a new sign-in fixes it. */
  readonly needsReconnect: boolean;
  constructor(input: { status: number; code: string; message: string; logId?: string | null; needsReconnect?: boolean }) {
    super(input.message);
    this.name = "TiktokApiError";
    this.status = input.status;
    this.code = input.code;
    this.logId = input.logId ?? null;
    this.needsReconnect = input.needsReconnect ?? false;
  }
}

/**
 * TikTok's error codes in words a person can act on. The ones about the
 * audit matter most: until TikTok has audited the Agent OS app, posts are
 * private and the account must be private while posting.
 */
export function describeTiktokError(code: string, status: number, raw: string): { message: string; needsReconnect: boolean } {
  switch (code) {
    case "access_token_invalid":
      return { message: "TikTok no longer accepts this sign-in. The TikTok account needs to be connected again.", needsReconnect: true };
    case "scope_not_authorized":
      return {
        message:
          "The TikTok sign-in doesn't include this permission (it was switched off on TikTok's screen). Connect TikTok again and leave every permission on.",
        needsReconnect: true,
      };
    case "rate_limit_exceeded":
      return { message: "TikTok is limiting requests right now. Wait a minute before trying again; don't retry in a loop.", needsReconnect: false };
    case "spam_risk_too_many_posts":
      return {
        message:
          "TikTok's daily posting limit for this account is reached (about 15 posts a day, counted across every app). Try again tomorrow.",
        needsReconnect: false,
      };
    case "spam_risk_user_banned_from_posting":
      return { message: "TikTok has blocked this account from posting for now. The person has to sort it out in the TikTok app.", needsReconnect: false };
    case "spam_risk_too_many_pending_share":
      return {
        message:
          "Five drafts are already waiting in this account's TikTok inbox, which is TikTok's limit. The person has to post or discard one in the TikTok app first.",
        needsReconnect: false,
      };
    case "reached_active_user_cap":
      return {
        message:
          "TikTok limits how many people can post through Agent OS each day, and today's limit is reached. Try again tomorrow, or send the video as a draft with `tiktok_draft`.",
        needsReconnect: false,
      };
    case "unaudited_client_can_only_post_to_private_accounts":
      return {
        message:
          "TikTok hasn't finished its audit of Agent OS yet. Until it has, TikTok only lets Agent OS post while the TikTok account is set to private, and the post is visible only to its owner. " +
          "The person can either switch the account to private in the TikTok app (Settings → Privacy) and approve again, or use `tiktok_draft`, which they finish in the TikTok app with any visibility.",
        needsReconnect: false,
      };
    case "url_ownership_unverified":
      return { message: "TikTok has not verified the Agent OS video download address for this app. Ask the app administrator to verify it in the TikTok developer portal.", needsReconnect: false };
    case "privacy_level_option_mismatch":
      return {
        message: "TikTok doesn't offer that visibility for this account right now. Ask for approval again so the person can pick from the current options.",
        needsReconnect: false,
      };
    default:
      return {
        message: raw ? `TikTok refused the request (${code}): ${raw}` : `TikTok refused the request (${code || `HTTP ${status}`}).`,
        needsReconnect: status === 401,
      };
  }
}

type Envelope<T> = { data?: T; error?: { code?: string; message?: string; log_id?: string } };

/**
 * Post ids are 19-digit integers, which a JSON number can't hold exactly
 * (`7436912345678901234` reads back as `…901000`). Turn the integers in the
 * named array into strings before parsing.
 */
export function quoteBigIds(text: string, key: string): string {
  return text.replace(new RegExp(`("${key}"\\s*:\\s*\\[)([^\\]]*)(\\])`), (_match, open: string, inner: string, close: string) => {
    return `${open}${inner.replace(/(^|,)\s*(\d+)\s*(?=,|$)/g, '$1"$2"')}${close}`;
  });
}

export async function tiktokRequest<T>(
  auth: TiktokAuth,
  method: "GET" | "POST",
  path: string,
  options: { query?: Record<string, string>; body?: unknown; bigIdsIn?: string } = {},
  fetchImpl: FetchLike = fetch,
): Promise<T> {
  const url = new URL(path, TIKTOK_API);
  for (const [key, value] of Object.entries(options.query ?? {})) url.searchParams.set(key, value);
  let res: Response;
  try {
    res = await fetchImpl(url.toString(), {
      method,
      headers: {
        Authorization: `Bearer ${auth.accessToken}`,
        ...(method === "POST" ? { "Content-Type": "application/json; charset=UTF-8" } : {}),
      },
      ...(method === "POST" ? { body: JSON.stringify(options.body ?? {}) } : {}),
      signal: AbortSignal.timeout(30_000),
    });
  } catch (error) {
    throw new TiktokApiError({
      status: 0,
      code: "network",
      message: `Couldn't reach TikTok: ${error instanceof Error ? error.message : String(error)}`,
    });
  }
  const text = await res.text().catch(() => "");
  let body: Envelope<T> | null = null;
  try {
    body = JSON.parse(options.bigIdsIn ? quoteBigIds(text, options.bigIdsIn) : text) as Envelope<T>;
  } catch {
    body = null;
  }
  const code = body?.error?.code ?? (res.ok ? "ok" : `http_${res.status}`);
  if (!res.ok || code !== "ok") {
    const described = describeTiktokError(code, res.status, body?.error?.message ?? "");
    throw new TiktokApiError({ status: res.status, code, logId: body?.error?.log_id, ...described });
  }
  return (body?.data ?? {}) as T;
}

// ── Reading ──────────────────────────────────────────────────────────────

export type TiktokUser = {
  open_id?: string;
  display_name?: string;
  username?: string;
  bio_description?: string;
  profile_deep_link?: string;
  is_verified?: boolean;
  avatar_url?: string;
  follower_count?: number;
  following_count?: number;
  likes_count?: number;
  video_count?: number;
};

const USER_FIELDS =
  "open_id,display_name,username,bio_description,profile_deep_link,is_verified,avatar_url,follower_count,following_count,likes_count,video_count";

export async function fetchTiktokUser(auth: TiktokAuth, fetchImpl: FetchLike = fetch): Promise<TiktokUser> {
  const data = await tiktokRequest<{ user?: TiktokUser }>(auth, "GET", "/v2/user/info/", { query: { fields: USER_FIELDS } }, fetchImpl);
  return data.user ?? {};
}

export type TiktokVideo = {
  id?: string;
  create_time?: number;
  share_url?: string;
  video_description?: string;
  title?: string;
  duration?: number;
  width?: number;
  height?: number;
  like_count?: number;
  comment_count?: number;
  share_count?: number;
  view_count?: number;
};

// No cover image: its URL expires after six hours, so storing it is useless.
const VIDEO_FIELDS = "id,create_time,share_url,video_description,title,duration,width,height,like_count,comment_count,share_count,view_count";

/** The account's PUBLIC videos, newest first, up to 20 a page. */
export async function listTiktokVideos(
  auth: TiktokAuth,
  options: { cursor?: number | null; maxCount?: number } = {},
  fetchImpl: FetchLike = fetch,
): Promise<{ videos: TiktokVideo[]; cursor: number | null; hasMore: boolean }> {
  const data = await tiktokRequest<{ videos?: TiktokVideo[]; cursor?: number; has_more?: boolean }>(
    auth,
    "POST",
    "/v2/video/list/",
    {
      query: { fields: VIDEO_FIELDS },
      body: { max_count: Math.min(20, Math.max(1, options.maxCount ?? 20)), ...(options.cursor ? { cursor: options.cursor } : {}) },
    },
    fetchImpl,
  );
  return { videos: data.videos ?? [], cursor: data.cursor ?? null, hasMore: data.has_more === true };
}

// ── Posting ──────────────────────────────────────────────────────────────

export type TiktokPrivacyLevel = "PUBLIC_TO_EVERYONE" | "MUTUAL_FOLLOW_FRIENDS" | "FOLLOWER_OF_CREATOR" | "SELF_ONLY";

export const TIKTOK_PRIVACY_LEVELS: readonly TiktokPrivacyLevel[] = [
  "PUBLIC_TO_EVERYONE",
  "MUTUAL_FOLLOW_FRIENDS",
  "FOLLOWER_OF_CREATOR",
  "SELF_ONLY",
];

export type TiktokCreatorInfo = {
  creator_username?: string;
  creator_nickname?: string;
  privacy_level_options?: string[];
  comment_disabled?: boolean;
  duet_disabled?: boolean;
  stitch_disabled?: boolean;
  max_video_post_duration_sec?: number;
};

/** What this account may post right now. TikTok wants it asked fresh before every post. */
export async function queryTiktokCreatorInfo(auth: TiktokAuth, fetchImpl: FetchLike = fetch): Promise<TiktokCreatorInfo> {
  return tiktokRequest<TiktokCreatorInfo>(auth, "POST", "/v2/post/publish/creator_info/query/", {}, fetchImpl);
}

export type TiktokPostInfo = {
  title: string;
  privacy_level: TiktokPrivacyLevel;
  disable_comment: boolean;
  disable_duet: boolean;
  disable_stitch: boolean;
  brand_content_toggle: boolean;
  brand_organic_toggle: boolean;
  is_aigc?: boolean;
  video_cover_timestamp_ms?: number;
};

async function initTiktokPull(auth: TiktokAuth, path: string, videoUrl: string, postInfo: TiktokPostInfo | undefined, fetchImpl: FetchLike) {
  const data = await tiktokRequest<{ publish_id?: string }>(auth, "POST", path, {
    body: { ...(postInfo && { post_info: postInfo }), source_info: { source: "PULL_FROM_URL", video_url: videoUrl } },
  }, fetchImpl);
  if (!data.publish_id) throw new Error("TikTok did not return a publish ID. Check the account before trying again.");
  return { publishId: data.publish_id };
}

export function initTiktokDirectPost(auth: TiktokAuth, input: { postInfo: TiktokPostInfo; videoUrl: string }, fetchImpl: FetchLike = fetch) {
  return initTiktokPull(auth, "/v2/post/publish/video/init/", input.videoUrl, input.postInfo, fetchImpl);
}

export function initTiktokInboxUpload(auth: TiktokAuth, input: { videoUrl: string }, fetchImpl: FetchLike = fetch) {
  return initTiktokPull(auth, "/v2/post/publish/inbox/video/init/", input.videoUrl, undefined, fetchImpl);
}

export type TiktokPostStatus = {
  status: "PROCESSING_UPLOAD" | "PROCESSING_DOWNLOAD" | "SEND_TO_USER_INBOX" | "PUBLISH_COMPLETE" | "FAILED" | string;
  failReason: string | null;
  /** Only for a public post, after TikTok's review. */
  postIds: string[];
};

export async function fetchTiktokPostStatus(auth: TiktokAuth, publishId: string, fetchImpl: FetchLike = fetch): Promise<TiktokPostStatus> {
  const data = await tiktokRequest<{
    status?: string;
    fail_reason?: string;
    // TikTok spells it this way.
    publicaly_available_post_id?: Array<string | number>;
  }>(auth, "POST", "/v2/post/publish/status/fetch/", { body: { publish_id: publishId }, bigIdsIn: "publicaly_available_post_id" }, fetchImpl);
  return {
    status: data.status ?? "PROCESSING_UPLOAD",
    failReason: data.fail_reason || null,
    postIds: (data.publicaly_available_post_id ?? []).map(String),
  };
}

/** Why TikTok failed a post, in words. */
export function describeTiktokFailReason(reason: string | null): string {
  switch (reason) {
    case "file_format_check_failed":
      return "TikTok couldn't read the video's format. Export it as MP4 (H.264) and try again.";
    case "duration_check_failed":
      return "The video is longer than this account may post.";
    case "frame_rate_check_failed":
      return "The video's frame rate is outside what TikTok takes (23 to 60 frames per second).";
    case "picture_size_check_failed":
      return "The video's size is outside what TikTok takes (each side 360 to 4096 pixels).";
    case "publish_cancelled":
      return "The post was cancelled.";
    case "auth_removed":
      return "Agent OS's access to the TikTok account was removed before the post finished.";
    case "spam_risk_too_many_posts":
      return "TikTok's daily posting limit for this account is reached.";
    case "spam_risk_user_banned_from_posting":
      return "TikTok has blocked this account from posting for now.";
    case "spam_risk_text":
      return "TikTok flagged the caption as spam. Rewrite it with fewer hashtags or links.";
    case "spam_risk":
      return "TikTok flagged the post as spam.";
    case "internal":
      return "TikTok had an internal problem with this post. Try again later.";
    default:
      return reason ? `TikTok failed the post (${reason}).` : "TikTok failed the post without saying why.";
  }
}

// ── Checks before anything is sent ───────────────────────────────────────

export function tiktokCaptionProblem(caption: string): string | null {
  if (caption.length > TIKTOK_MAX_CAPTION_UNITS) {
    return `The caption is ${caption.length} characters; TikTok takes up to ${TIKTOK_MAX_CAPTION_UNITS}.`;
  }
  return null;
}

export type TiktokVideoFacts = { width: number; height: number; seconds: number; fps: number | null };

/** Why TikTok would reject this video, or null. `maxSeconds` is the account's own limit. */
export function tiktokVideoProblem(facts: TiktokVideoFacts | null, size: number, maxSeconds: number | null): string | null {
  if (size > TIKTOK_MAX_VIDEO_BYTES) return `The video is ${(size / 1024 ** 3).toFixed(1)} GB; TikTok takes up to 4 GB.`;
  if (!facts) return null; // unreadable here; TikTok checks it again
  const limit = maxSeconds ?? TIKTOK_API_MAX_SECONDS;
  if (facts.seconds > limit) {
    return `The video is ${facts.seconds} seconds long; this TikTok account can post up to ${limit} seconds. Trim it first.`;
  }
  for (const side of [facts.width, facts.height]) {
    if (side < TIKTOK_MIN_SIDE || side > TIKTOK_MAX_SIDE) {
      return `The video is ${facts.width}×${facts.height}; TikTok takes ${TIKTOK_MIN_SIDE} to ${TIKTOK_MAX_SIDE} pixels on each side.`;
    }
  }
  if (facts.fps !== null && (facts.fps < TIKTOK_MIN_FPS || facts.fps > TIKTOK_MAX_FPS)) {
    return `The video runs at ${facts.fps.toFixed(0)} frames per second; TikTok takes ${TIKTOK_MIN_FPS} to ${TIKTOK_MAX_FPS}. Re-export it at 30.`;
  }
  return null;
}

/**
 * The key under which the person's choices for one post are kept between the
 * approval card and this tool: the agent's own arguments, hashed. The control
 * plane computes the same value (src/lib/tiktok/post-settings.ts); the test
 * vectors on both sides keep them equal.
 */
export function tiktokPostKey(input: { video: string; caption: string }): string {
  return createHash("sha256").update(JSON.stringify([input.video, input.caption])).digest("hex");
}

export function tiktokProfileUrl(username: string | null | undefined): string | null {
  return username ? `https://www.tiktok.com/@${username}` : null;
}

export function tiktokVideoUrl(username: string | null | undefined, postId: string): string | null {
  return username ? `https://www.tiktok.com/@${username}/video/${postId}` : null;
}
