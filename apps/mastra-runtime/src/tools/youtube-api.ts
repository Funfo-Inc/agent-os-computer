/**
 * YouTube API client for the `youtube_*` tools — running the channel of the
 * person who connected the agent (the `youtube` connection lane), through the
 * YouTube Data API v3 and the YouTube Analytics API v2, on the Agent OS Google
 * app.
 *
 * Why the API and never youtube.com / YouTube Studio in a browser: YouTube's
 * Terms of Service forbid accessing the service "using any automated means
 * (such as robots, botnets or scrapers)", and Studio is where channels get
 * flagged for it. The API is the sanctioned route.
 *
 * What the API can do here: upload videos (a vertical or square video up to
 * three minutes becomes a Short by itself — there is no separate Shorts API),
 * schedule them, set thumbnails, add them to playlists, edit and delete them,
 * read comments, reply to and moderate them, and read channel analytics. What
 * it can't: Community posts (no API at all), end screens and cards, Shorts
 * sounds and remixes, monetization settings, and live chat outside a stream.
 *
 * Quota: YouTube meters every call against the Google Cloud project that owns
 * the OAuth client — Agent OS's, shared by every agent computer (10,000 units a
 * day by default; an upload counts against a separate uploads bucket). So the
 * tools prefer cheap reads, and a `quotaExceeded` error tells the agent to stop
 * for the day rather than retry.
 *
 * The token comes from the control plane per call (`/api/runtime/youtube/
 * token`) and is never stored here.
 */

export const YOUTUBE_API_BASE = "https://www.googleapis.com/youtube/v3";
export const YOUTUBE_UPLOAD_BASE = "https://www.googleapis.com/upload/youtube/v3";
export const YOUTUBE_ANALYTICS_BASE = "https://youtubeanalytics.googleapis.com/v2";

/** YouTube's limits on video metadata (videos resource reference). */
export const YOUTUBE_MAX_TITLE = 100;
export const YOUTUBE_MAX_DESCRIPTION_BYTES = 5000;
export const YOUTUBE_MAX_TAGS_CHARS = 500;
/** A Short: vertical or square, up to three minutes (uploads after 2024-10-15). */
export const YOUTUBE_SHORT_MAX_SECONDS = 180;
/** Channels that haven't verified a phone number can upload up to 15 minutes. */
export const YOUTUBE_UNVERIFIED_MAX_SECONDS = 15 * 60;
export const YOUTUBE_MAX_THUMBNAIL_BYTES = 2 * 1024 * 1024;
export const YOUTUBE_MAX_COMMENT_CHARS = 10_000;

/** Resumable upload chunks must be multiples of 256 KiB; 8 MiB keeps requests short. */
export const YOUTUBE_UPLOAD_CHUNK_BYTES = 8 * 1024 * 1024;

export type YoutubeAuth = {
  accessToken: string;
  /** The channel the token acts as (`UC…`). */
  channelId: string;
  channelTitle: string | null;
  email: string | null;
};

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

// --- errors ------------------------------------------------------------------------

export class YoutubeApiError extends Error {
  readonly status: number;
  readonly reason: string | null;
  /** The connection is expired, revoked or missing a permission: show the YouTube card. */
  readonly needsReconnect: boolean;
  constructor(message: string, status: number, reason: string | null = null, needsReconnect = false) {
    super(message);
    this.name = "YoutubeApiError";
    this.status = status;
    this.reason = reason;
    this.needsReconnect = needsReconnect;
  }
}

const RECONNECT_HINT =
  "Call `request_connection` with lane 'youtube' to show the YouTube card so the person can reconnect, then end your turn.";

type GoogleErrorBody = {
  error?: {
    code?: number;
    message?: string;
    errors?: Array<{ reason?: string; message?: string }>;
  };
};

function errorParts(body: unknown): { reason: string | null; message: string } {
  if (body && typeof body === "object") {
    const err = (body as GoogleErrorBody).error;
    if (err && typeof err === "object") {
      const reason = err.errors?.find((entry) => typeof entry?.reason === "string")?.reason ?? null;
      return { reason, message: typeof err.message === "string" ? err.message : "" };
    }
  }
  return { reason: null, message: typeof body === "string" ? body.slice(0, 300) : "" };
}

/** Turn a YouTube error response into a message the agent can act on. */
export function describeYoutubeError(status: number, body: unknown): YoutubeApiError {
  const { reason, message } = errorParts(body);
  const detail = message ? ` (${message})` : "";
  switch (reason) {
    case "quotaExceeded":
    case "dailyLimitExceeded":
      return new YoutubeApiError(
        "YouTube's daily API quota for Agent OS is used up. It resets at midnight Pacific time. Stop for today and don't retry: tell the person, and pick it up tomorrow.",
        status,
        reason,
      );
    case "uploadLimitExceeded":
      return new YoutubeApiError(
        "This channel reached YouTube's limit on uploads for now. Try again tomorrow — don't retry now.",
        status,
        reason,
      );
    case "rateLimitExceeded":
    case "userRateLimitExceeded":
      return new YoutubeApiError(
        "YouTube says too many requests too quickly. Wait a few minutes before the next call.",
        status,
        reason,
      );
    case "youtubeSignupRequired":
    case "channelNotFound":
      return new YoutubeApiError(
        `The connected Google account has no YouTube channel. The person creates one at youtube.com (or picks the channel when signing in), then reconnects. ${RECONNECT_HINT}`,
        status,
        reason,
        true,
      );
    case "insufficientPermissions":
    case "ACCESS_TOKEN_SCOPE_INSUFFICIENT":
      return new YoutubeApiError(
        `The YouTube sign-in is missing a permission this needs (it was granted with some boxes unticked). ${RECONNECT_HINT}`,
        status,
        reason,
        true,
      );
    case "commentsDisabled":
      return new YoutubeApiError("Comments are turned off on this video, so it can't be replied to.", status, reason);
    case "videoNotFound":
      return new YoutubeApiError(
        "YouTube can't find that video on this channel (wrong id, or it was deleted).",
        status,
        reason,
      );
    case "commentNotFound":
    case "parentCommentNotFound":
      return new YoutubeApiError("YouTube can't find that comment (it may have been deleted).", status, reason);
    case "invalidPublishAt":
      return new YoutubeApiError(
        `YouTube rejected the scheduled time${detail}. It must be in the future, and only a video that is private and was never public can be scheduled.`,
        status,
        reason,
      );
    case "invalidTitle":
    case "invalidDescription":
    case "invalidTags":
    case "invalidCategoryId":
    case "invalidVideoMetadata":
      return new YoutubeApiError(`YouTube rejected the video details${detail}.`, status, reason);
    default:
      break;
  }
  if (status === 401) {
    return new YoutubeApiError(
      `YouTube no longer accepts this agent's sign-in (it was revoked in the Google account, or the password changed). ${RECONNECT_HINT}`,
      status,
      reason,
      true,
    );
  }
  if (status === 403) {
    return new YoutubeApiError(
      `YouTube refused${detail}. The agent can only act on the connected channel's own videos and their comments.`,
      status,
      reason,
    );
  }
  if (status === 404) {
    return new YoutubeApiError(`YouTube couldn't find that${detail}.`, status, reason);
  }
  if (status >= 500) {
    return new YoutubeApiError(`YouTube had a problem on its side (HTTP ${status}${detail ? `,${detail}` : ""}).`, status, reason);
  }
  return new YoutubeApiError(`YouTube rejected the request (HTTP ${status}${detail}).`, status, reason);
}

// --- requests ----------------------------------------------------------------------

async function readBody(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

export type YoutubeRequest = {
  method: "GET" | "POST" | "PUT" | "DELETE";
  /** Absolute URL, or a path under the Data API base (e.g. `/videos`). */
  path: string;
  query?: Record<string, string | number | boolean | null | undefined>;
  body?: unknown;
  timeoutMs?: number;
};

export function youtubeUrl(path: string, query?: YoutubeRequest["query"]): string {
  const url = new URL(path.startsWith("https://") ? path : `${YOUTUBE_API_BASE}${path}`);
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === null || value === undefined || value === "") continue;
    url.searchParams.set(key, String(value));
  }
  return url.toString();
}

export async function youtubeRequest<T>(
  auth: Pick<YoutubeAuth, "accessToken">,
  request: YoutubeRequest,
  fetchImpl: FetchLike = fetch,
): Promise<T | null> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${auth.accessToken}`,
    Accept: "application/json",
  };
  if (request.body !== undefined) headers["Content-Type"] = "application/json; charset=UTF-8";
  const res = await fetchImpl(youtubeUrl(request.path, request.query), {
    method: request.method,
    headers,
    ...(request.body !== undefined ? { body: JSON.stringify(request.body) } : {}),
    signal: AbortSignal.timeout(request.timeoutMs ?? 30_000),
  });
  const data = await readBody(res);
  if (!res.ok) throw describeYoutubeError(res.status, data);
  return data as T | null;
}

// --- text checks -------------------------------------------------------------------

/** Bytes as YouTube counts them for the description limit (UTF-8). */
export function utf8Bytes(text: string): number {
  return Buffer.byteLength(text, "utf8");
}

/**
 * How YouTube counts the 500-character tag limit: the tags joined with commas,
 * with quotes around any tag that contains a space.
 */
export function youtubeTagsLength(tags: readonly string[]): number {
  if (!tags.length) return 0;
  return tags.reduce((sum, tag) => sum + tag.length + (/\s/.test(tag) ? 2 : 0), 0) + (tags.length - 1);
}

/** Why YouTube would reject this title / description / tag set, or null. */
export function youtubeMetadataProblem(input: {
  title?: string | null;
  description?: string | null;
  tags?: readonly string[] | null;
}): string | null {
  if (input.title !== undefined && input.title !== null) {
    const title = input.title.trim();
    if (!title) return "`title` is empty — a YouTube video needs a title.";
    if (Array.from(title).length > YOUTUBE_MAX_TITLE) {
      return `The title is ${Array.from(title).length} characters; YouTube allows ${YOUTUBE_MAX_TITLE}.`;
    }
    if (/[<>]/.test(title)) return "YouTube doesn't allow `<` or `>` in a title.";
  }
  if (input.description !== undefined && input.description !== null) {
    const bytes = utf8Bytes(input.description);
    if (bytes > YOUTUBE_MAX_DESCRIPTION_BYTES) {
      return `The description is ${bytes} bytes; YouTube allows ${YOUTUBE_MAX_DESCRIPTION_BYTES} (Japanese and Chinese characters count 3 bytes each). Shorten it.`;
    }
    if (/[<>]/.test(input.description)) return "YouTube doesn't allow `<` or `>` in a description.";
  }
  if (input.tags) {
    const tags = input.tags.map((tag) => tag.trim()).filter(Boolean);
    const length = youtubeTagsLength(tags);
    if (length > YOUTUBE_MAX_TAGS_CHARS) {
      return `The tags add up to ${length} characters; YouTube allows ${YOUTUBE_MAX_TAGS_CHARS} in total. Drop some.`;
    }
    if (tags.some((tag) => /[<>,]/.test(tag))) return "A tag can't contain `<`, `>` or a comma.";
  }
  return null;
}

// --- categories --------------------------------------------------------------------

/** YouTube's assignable video categories (the same ids in every region we serve). */
export const YOUTUBE_CATEGORIES = {
  film_animation: "1",
  autos_vehicles: "2",
  music: "10",
  pets_animals: "15",
  sports: "17",
  travel_events: "19",
  gaming: "20",
  people_blogs: "22",
  comedy: "23",
  entertainment: "24",
  news_politics: "25",
  howto_style: "26",
  education: "27",
  science_technology: "28",
  nonprofits_activism: "29",
} as const;

export type YoutubeCategory = keyof typeof YOUTUBE_CATEGORIES;
export const YOUTUBE_CATEGORY_NAMES = Object.keys(YOUTUBE_CATEGORIES) as [YoutubeCategory, ...YoutubeCategory[]];

export function youtubeCategoryName(id: string | null | undefined): YoutubeCategory | null {
  if (!id) return null;
  const entry = Object.entries(YOUTUBE_CATEGORIES).find(([, value]) => value === id);
  return (entry?.[0] as YoutubeCategory | undefined) ?? null;
}

// --- links and ids -----------------------------------------------------------------

export function youtubeVideoUrl(videoId: string): string {
  return `https://www.youtube.com/watch?v=${videoId}`;
}

export function youtubeStudioUrl(videoId: string): string {
  return `https://studio.youtube.com/video/${videoId}/edit`;
}

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

/** A video id from an id or any youtube.com / youtu.be link; null when it isn't one. */
export function parseYoutubeVideoId(value: string): string | null {
  const raw = value.trim();
  if (VIDEO_ID_RE.test(raw)) return raw;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^www\.|^m\./, "");
  let candidate: string | null = null;
  if (host === "youtu.be") candidate = url.pathname.slice(1).split("/")[0] ?? null;
  else if (host === "youtube.com" || host === "studio.youtube.com" || host === "music.youtube.com") {
    candidate = url.searchParams.get("v");
    if (!candidate) {
      const match = url.pathname.match(/^\/(?:shorts|embed|live|v|video)\/([^/?#]+)/);
      candidate = match?.[1] ?? null;
    }
  }
  return candidate && VIDEO_ID_RE.test(candidate) ? candidate : null;
}

/** ISO 8601 duration (`PT1M5S`) → seconds; null when unparseable. */
export function isoDurationSeconds(duration: string | null | undefined): number | null {
  if (!duration) return null;
  const match = duration.match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/);
  if (!match) return null;
  const [, d, h, m, s] = match;
  return Number(d ?? 0) * 86_400 + Number(h ?? 0) * 3600 + Number(m ?? 0) * 60 + Math.round(Number(s ?? 0));
}

// --- channel -----------------------------------------------------------------------

export type YoutubeChannelResource = {
  id: string;
  snippet?: { title?: string; customUrl?: string; description?: string; publishedAt?: string };
  statistics?: {
    viewCount?: string;
    subscriberCount?: string;
    hiddenSubscriberCount?: boolean;
    videoCount?: string;
  };
  contentDetails?: { relatedPlaylists?: { uploads?: string } };
  status?: { longUploadsStatus?: string; madeForKids?: boolean; privacyStatus?: string };
};

export async function fetchMyChannel(auth: YoutubeAuth, fetchImpl: FetchLike): Promise<YoutubeChannelResource> {
  const data = await youtubeRequest<{ items?: YoutubeChannelResource[] }>(
    auth,
    { method: "GET", path: "/channels", query: { part: "snippet,statistics,contentDetails,status", mine: true } },
    fetchImpl,
  );
  const channel = data?.items?.[0];
  if (!channel) {
    throw new YoutubeApiError(
      `The connected Google account has no YouTube channel. ${RECONNECT_HINT}`,
      404,
      "channelNotFound",
      true,
    );
  }
  return channel;
}

// --- videos ------------------------------------------------------------------------

export type YoutubePrivacy = "public" | "unlisted" | "private";

export type YoutubeVideoResource = {
  id: string;
  snippet?: {
    title?: string;
    description?: string;
    tags?: string[];
    categoryId?: string;
    publishedAt?: string;
    defaultLanguage?: string;
    defaultAudioLanguage?: string;
    thumbnails?: Record<string, { url?: string }>;
  };
  status?: {
    uploadStatus?: string;
    failureReason?: string;
    rejectionReason?: string;
    privacyStatus?: YoutubePrivacy;
    publishAt?: string;
    license?: string;
    embeddable?: boolean;
    publicStatsViewable?: boolean;
    madeForKids?: boolean;
    selfDeclaredMadeForKids?: boolean;
    containsSyntheticMedia?: boolean;
  };
  statistics?: { viewCount?: string; likeCount?: string; commentCount?: string };
  contentDetails?: { duration?: string };
};

/** What a person sets on a video — the writable parts of `snippet` and `status`. */
export type YoutubeVideoMetadata = {
  title: string;
  description: string;
  tags: string[];
  categoryId: string;
  defaultLanguage?: string;
  privacyStatus: YoutubePrivacy;
  publishAt?: string;
  selfDeclaredMadeForKids: boolean;
  containsSyntheticMedia: boolean;
};

export function videoInsertBody(meta: YoutubeVideoMetadata): Record<string, unknown> {
  return {
    snippet: {
      title: meta.title,
      description: meta.description,
      ...(meta.tags.length ? { tags: meta.tags } : {}),
      categoryId: meta.categoryId,
      ...(meta.defaultLanguage ? { defaultLanguage: meta.defaultLanguage, defaultAudioLanguage: meta.defaultLanguage } : {}),
    },
    status: {
      privacyStatus: meta.publishAt ? "private" : meta.privacyStatus,
      ...(meta.publishAt ? { publishAt: meta.publishAt } : {}),
      selfDeclaredMadeForKids: meta.selfDeclaredMadeForKids,
      containsSyntheticMedia: meta.containsSyntheticMedia,
    },
  };
}

export async function listVideos(
  auth: YoutubeAuth,
  ids: readonly string[],
  fetchImpl: FetchLike,
): Promise<YoutubeVideoResource[]> {
  if (!ids.length) return [];
  const data = await youtubeRequest<{ items?: YoutubeVideoResource[] }>(
    auth,
    {
      method: "GET",
      path: "/videos",
      query: { part: "snippet,status,statistics,contentDetails", id: ids.slice(0, 50).join(","), maxResults: 50 },
    },
    fetchImpl,
  );
  return data?.items ?? [];
}

/** The newest uploads of the channel (private and scheduled included, for its owner). */
export async function listRecentUploadIds(
  auth: YoutubeAuth,
  uploadsPlaylistId: string,
  limit: number,
  fetchImpl: FetchLike,
): Promise<string[]> {
  const data = await youtubeRequest<{ items?: Array<{ contentDetails?: { videoId?: string } }> }>(
    auth,
    {
      method: "GET",
      path: "/playlistItems",
      query: { part: "contentDetails", playlistId: uploadsPlaylistId, maxResults: Math.min(50, Math.max(1, limit)) },
    },
    fetchImpl,
  );
  return (data?.items ?? [])
    .map((item) => item.contentDetails?.videoId)
    .filter((id): id is string => typeof id === "string");
}

/**
 * `videos.update` REPLACES the parts it is sent — a missing field is cleared —
 * so an edit starts from the video as it is and changes only what was asked.
 */
export function mergeVideoUpdate(
  current: YoutubeVideoResource,
  change: Partial<YoutubeVideoMetadata> & { tags?: string[] },
): Record<string, unknown> {
  const snippet = current.snippet ?? {};
  const status = current.status ?? {};
  const publishAt = change.publishAt ?? (change.privacyStatus ? undefined : status.publishAt);
  const privacyStatus = change.publishAt ? "private" : (change.privacyStatus ?? status.privacyStatus ?? "private");
  // `selfDeclaredMadeForKids` is what the owner set; `madeForKids` is YouTube's
  // resulting designation. Either keeps the audience setting through the edit.
  const madeForKids = change.selfDeclaredMadeForKids ?? status.selfDeclaredMadeForKids ?? status.madeForKids;
  const synthetic = change.containsSyntheticMedia ?? status.containsSyntheticMedia;
  const language = change.defaultLanguage ?? snippet.defaultLanguage;
  return {
    id: current.id,
    snippet: {
      title: change.title ?? snippet.title ?? "",
      description: change.description ?? snippet.description ?? "",
      tags: change.tags ?? snippet.tags ?? [],
      categoryId: change.categoryId ?? snippet.categoryId ?? YOUTUBE_CATEGORIES.people_blogs,
      ...(language ? { defaultLanguage: language } : {}),
      ...(snippet.defaultAudioLanguage ? { defaultAudioLanguage: snippet.defaultAudioLanguage } : {}),
    },
    status: {
      privacyStatus,
      ...(publishAt && privacyStatus === "private" ? { publishAt } : {}),
      ...(typeof status.embeddable === "boolean" ? { embeddable: status.embeddable } : {}),
      ...(status.license ? { license: status.license } : {}),
      ...(typeof status.publicStatsViewable === "boolean" ? { publicStatsViewable: status.publicStatsViewable } : {}),
      ...(typeof madeForKids === "boolean" ? { selfDeclaredMadeForKids: madeForKids } : {}),
      ...(typeof synthetic === "boolean" ? { containsSyntheticMedia: synthetic } : {}),
    },
  };
}

// --- resumable upload --------------------------------------------------------------

export type UploadSource = {
  size: number;
  mime: string;
  /** Bytes [start, end] inclusive. */
  readPart: (start: number, end: number) => Promise<Uint8Array>;
};

export class YoutubeUploadUnknownError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "YoutubeUploadUnknownError";
  }
}

type UploadHooks = { pause?: (ms: number) => Promise<void>; chunkBytes?: number; maxRetries?: number };

const defaultPause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function nextOffsetFromRange(range: string | null): number {
  // `Range: bytes=0-1048575` → the server holds bytes 0..1048575; resume at 1048576.
  const match = range?.match(/bytes=\d+-(\d+)/);
  return match ? Number(match[1]) + 1 : 0;
}

/**
 * Upload a video with YouTube's resumable protocol: one session, sent in
 * chunks. A dropped chunk is resumed from what YouTube says it holds, and when
 * the outcome of the last chunk is unknown the session is asked — so a retry
 * can never create a second copy of the video. A new session is never opened
 * after bytes were sent.
 */
export async function uploadYoutubeVideo(
  auth: YoutubeAuth,
  meta: YoutubeVideoMetadata,
  source: UploadSource,
  options: { notifySubscribers: boolean },
  fetchImpl: FetchLike,
  hooks: UploadHooks = {},
): Promise<YoutubeVideoResource> {
  const pause = hooks.pause ?? defaultPause;
  const chunkBytes = hooks.chunkBytes ?? YOUTUBE_UPLOAD_CHUNK_BYTES;
  const maxRetries = hooks.maxRetries ?? 5;

  const start = await fetchImpl(
    youtubeUrl(`${YOUTUBE_UPLOAD_BASE}/videos`, {
      uploadType: "resumable",
      part: "snippet,status",
      notifySubscribers: options.notifySubscribers ? "true" : "false",
    }),
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${auth.accessToken}`,
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Length": String(source.size),
        "X-Upload-Content-Type": source.mime,
      },
      body: JSON.stringify(videoInsertBody(meta)),
      signal: AbortSignal.timeout(30_000),
    },
  );
  if (!start.ok) throw describeYoutubeError(start.status, await readBody(start));
  const session = start.headers.get("location");
  if (!session) throw new YoutubeApiError("YouTube didn't open an upload session.", start.status);

  let offset = 0;
  let retries = 0;
  let sentAny = false;

  const askSession = async (): Promise<Response> =>
    fetchImpl(session, {
      method: "PUT",
      headers: { Authorization: `Bearer ${auth.accessToken}`, "Content-Range": `bytes */${source.size}` },
      redirect: "manual",
      signal: AbortSignal.timeout(30_000),
    });

  for (;;) {
    const end = Math.min(offset + chunkBytes, source.size) - 1;
    let res: Response | null = null;
    try {
      const bytes = await source.readPart(offset, end);
      sentAny = true;
      res = await fetchImpl(session, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${auth.accessToken}`,
          "Content-Type": source.mime,
          "Content-Range": `bytes ${offset}-${end}/${source.size}`,
        },
        body: bytes,
        redirect: "manual",
        signal: AbortSignal.timeout(180_000),
      });
    } catch {
      res = null;
    }

    if (res && (res.status === 200 || res.status === 201)) {
      return (await readBody(res)) as YoutubeVideoResource;
    }
    if (res && res.status === 308) {
      offset = nextOffsetFromRange(res.headers.get("range"));
      retries = 0;
      continue;
    }
    if (res && res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) {
      throw describeYoutubeError(res.status, await readBody(res));
    }

    // A network failure, a timeout, or a 5xx: ask the session what it holds.
    retries += 1;
    if (retries > maxRetries) {
      throw new YoutubeUploadUnknownError(
        sentAny
          ? "The upload kept failing part-way, so YouTube MAY have the video. Don't upload again: call `youtube_videos` first and look for it."
          : "The upload couldn't start sending. Nothing reached YouTube; it's safe to try again later.",
      );
    }
    await pause(Math.min(30_000, 1000 * 2 ** (retries - 1)));
    let status: Response;
    try {
      status = await askSession();
    } catch {
      continue;
    }
    if (status.status === 200 || status.status === 201) return (await readBody(status)) as YoutubeVideoResource;
    if (status.status === 308) {
      offset = nextOffsetFromRange(status.headers.get("range"));
      continue;
    }
    if (status.status === 404 || status.status === 410) {
      throw new YoutubeApiError(
        "YouTube closed the upload session before the video arrived, so no video was created. Try the upload again.",
        status.status,
      );
    }
    // Another 5xx: loop and retry the chunk from the last known offset.
  }
}

// --- thumbnails / playlists --------------------------------------------------------

export async function setYoutubeThumbnail(
  auth: YoutubeAuth,
  videoId: string,
  image: { bytes: Uint8Array; mime: string },
  fetchImpl: FetchLike,
): Promise<void> {
  const res = await fetchImpl(
    youtubeUrl(`${YOUTUBE_UPLOAD_BASE}/thumbnails/set`, { videoId, uploadType: "media" }),
    {
      method: "POST",
      headers: { Authorization: `Bearer ${auth.accessToken}`, "Content-Type": image.mime },
      body: image.bytes,
      signal: AbortSignal.timeout(60_000),
    },
  );
  if (res.ok) return;
  const body = await readBody(res);
  const { message } = errorParts(body);
  if (res.status === 403 && /thumbnail/i.test(message)) {
    throw new YoutubeApiError(
      "YouTube won't take a custom thumbnail from this channel yet: the channel has to verify a phone number first (youtube.com/verify). The video itself is fine.",
      403,
      "forbidden",
    );
  }
  throw describeYoutubeError(res.status, body);
}

export async function addToPlaylist(
  auth: YoutubeAuth,
  playlistId: string,
  videoId: string,
  fetchImpl: FetchLike,
): Promise<void> {
  await youtubeRequest(
    auth,
    {
      method: "POST",
      path: "/playlistItems",
      query: { part: "snippet" },
      body: { snippet: { playlistId, resourceId: { kind: "youtube#video", videoId } } },
    },
    fetchImpl,
  );
}

// --- comments ----------------------------------------------------------------------

export type YoutubeCommentResource = {
  id: string;
  snippet?: {
    authorDisplayName?: string;
    authorChannelId?: { value?: string };
    textDisplay?: string;
    textOriginal?: string;
    likeCount?: number;
    publishedAt?: string;
    updatedAt?: string;
    parentId?: string;
    moderationStatus?: string;
  };
};

export type YoutubeCommentThreadResource = {
  id: string;
  snippet?: {
    videoId?: string;
    channelId?: string;
    canReply?: boolean;
    totalReplyCount?: number;
    topLevelComment?: YoutubeCommentResource;
  };
  replies?: { comments?: YoutubeCommentResource[] };
};

/** Comment text as plain text: `textFormat=plainText` already strips markup; this trims and bounds it. */
export function commentText(comment: YoutubeCommentResource | undefined, max = 1200): string {
  const text = (comment?.snippet?.textOriginal ?? comment?.snippet?.textDisplay ?? "").trim();
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

// --- analytics ---------------------------------------------------------------------

export type AnalyticsReport = {
  columnHeaders?: Array<{ name?: string }>;
  rows?: Array<Array<string | number>>;
};

/** Analytics rows as objects keyed by column name. */
export function analyticsRows(report: AnalyticsReport | null): Array<Record<string, string | number>> {
  const names = (report?.columnHeaders ?? []).map((header, index) => header.name ?? `column${index}`);
  return (report?.rows ?? []).map((row) => Object.fromEntries(row.map((value, index) => [names[index]!, value])));
}
