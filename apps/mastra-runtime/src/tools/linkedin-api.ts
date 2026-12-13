/**
 * LinkedIn REST API client for the `linkedin_*` tools — posting as the member
 * who connected the agent (the `linkedin` connection lane), through the Agent
 * OS LinkedIn app's self-serve "Share on LinkedIn" product.
 *
 * Why the API and never linkedin.com in a browser: LinkedIn's User Agreement
 * §8.2 bans "bots or other unauthorized automated methods" that create, like
 * or share posts, and it restricts or shuts down accounts that use them.
 *
 * What a self-serve app may do (docs/plans/social-media-talents.md → LinkedIn):
 * create posts as the member (text, article/link card, image, 2–20 images,
 * video, document, poll), edit a post's text, delete a post. It may NOT read
 * posts back (`r_member_social` is closed), comment or react
 * (`w_member_social_feed` comes with the Community Management API), see
 * analytics, or post as a company Page.
 *
 * The token comes from the control plane per call (`/api/runtime/linkedin/
 * token`) and is never stored here. LinkedIn issues it for 60 days with no
 * refresh token, so callers surface the expiry.
 */

export const LINKEDIN_API_BASE = "https://api.linkedin.com";

/**
 * The Marketing API version every `/rest/*` call pins (`LinkedIn-Version`).
 * Each monthly version lives about a year: 202610 is supported until
 * 2027-10-15. Bump it at least yearly — a sunset version answers 426.
 */
export const LINKEDIN_API_VERSION = "202610";

/** LinkedIn's post text limit (its composer and help pages say 3,000 characters). */
export const LINKEDIN_MAX_COMMENTARY = 3000;

export type LinkedinAuth = {
  accessToken: string;
  /** `urn:li:person:<id>` — the author of every post and the owner of uploads. */
  personUrn: string;
  name: string | null;
  /** Epoch ms when LinkedIn stops accepting the token. */
  expiresAt: number;
};

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

// --- errors ------------------------------------------------------------------------

export class LinkedinApiError extends Error {
  readonly status: number;
  /** The connection is expired or revoked: show the LinkedIn card. */
  readonly needsReconnect: boolean;
  constructor(message: string, status: number, needsReconnect = false) {
    super(message);
    this.name = "LinkedinApiError";
    this.status = status;
    this.needsReconnect = needsReconnect;
  }
}

const RECONNECT_HINT =
  "Call `request_connection` with lane 'linkedin' to show the LinkedIn card so the person can reconnect, then end your turn.";

function errorText(body: unknown): string {
  if (body && typeof body === "object") {
    const record = body as Record<string, unknown>;
    const message = typeof record.message === "string" ? record.message : "";
    const code = typeof record.code === "string" ? record.code : "";
    return [code, message].filter(Boolean).join(": ");
  }
  return typeof body === "string" ? body.slice(0, 300) : "";
}

/** Turn a LinkedIn error response into a message the agent can act on. */
export function describeLinkedinError(status: number, body: unknown): LinkedinApiError {
  const detail = errorText(body);
  if (status === 401) {
    return new LinkedinApiError(
      `LinkedIn no longer accepts this agent's sign-in (it expired, or the person removed the app at linkedin.com). ${RECONNECT_HINT}`,
      status,
      true,
    );
  }
  if (status === 403) {
    return new LinkedinApiError(
      `LinkedIn refused: this sign-in isn't allowed to do that${detail ? ` (${detail})` : ""}. The agent can only post, edit and delete its own posts on the connected profile.`,
      status,
    );
  }
  if (status === 429) {
    return new LinkedinApiError(
      "LinkedIn's daily limit for this profile was reached (it resets at midnight UTC). Try again tomorrow — don't retry now.",
      status,
    );
  }
  if (status === 426) {
    return new LinkedinApiError(
      `LinkedIn retired the API version this agent computer uses (${LINKEDIN_API_VERSION}). Update the agent computer under Settings → Overview.`,
      status,
    );
  }
  if (status === 422 && /duplicate/i.test(detail)) {
    return new LinkedinApiError(
      "LinkedIn rejected the post as a duplicate of one already on the profile. Change the text before trying again.",
      status,
    );
  }
  if (status >= 500) {
    return new LinkedinApiError(
      `LinkedIn had a problem on its side (HTTP ${status}${detail ? `, ${detail}` : ""}).`,
      status,
    );
  }
  return new LinkedinApiError(
    `LinkedIn rejected the request (HTTP ${status}${detail ? `: ${detail}` : ""}).`,
    status,
  );
}

// --- requests ----------------------------------------------------------------------

export type LinkedinRequest = {
  method: "GET" | "POST" | "DELETE";
  /** Path under the API base, e.g. `/rest/posts`. */
  path: string;
  body?: unknown;
  /** Rest.li method override (`PARTIAL_UPDATE`, `DELETE`). */
  restliMethod?: string;
};

export type LinkedinResponse<T> = { status: number; headers: Headers; data: T | null };

export async function linkedinRequest<T>(
  auth: Pick<LinkedinAuth, "accessToken">,
  request: LinkedinRequest,
  fetchImpl: FetchLike = fetch,
): Promise<LinkedinResponse<T>> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${auth.accessToken}`,
    "LinkedIn-Version": LINKEDIN_API_VERSION,
    "X-Restli-Protocol-Version": "2.0.0",
    Accept: "application/json",
  };
  if (request.body !== undefined) headers["Content-Type"] = "application/json";
  if (request.restliMethod) headers["X-RestLi-Method"] = request.restliMethod;
  const res = await fetchImpl(`${LINKEDIN_API_BASE}${request.path}`, {
    method: request.method,
    headers,
    ...(request.body !== undefined ? { body: JSON.stringify(request.body) } : {}),
    signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  if (!res.ok) throw describeLinkedinError(res.status, data);
  return { status: res.status, headers: res.headers, data: data as T | null };
}

// --- text --------------------------------------------------------------------------

/**
 * Post text goes out in LinkedIn's "little text" format, where
 * `| { } @ [ ] ( ) < > # \ * _ ~` are markup and "all reserved characters need
 * to be escaped with a backslash, even if those characters are not used" —
 * unescaped, a stray parenthesis or asterisk silently mangles the post.
 *
 * Hashtags stay live: a `#` that starts a word (`#hiring`, `#採用`) is left
 * alone, which is LinkedIn's documented hashtag form. Mentions are not
 * supported (they need member ids this app can't look up), so `@` is always
 * plain text.
 */
export function escapeLittleText(text: string): string {
  let out = "";
  const chars = Array.from(text);
  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i]!;
    if (ch === "#") {
      const prev = i > 0 ? chars[i - 1]! : "";
      const next = chars[i + 1] ?? "";
      const startsWord = !prev || !/[\p{L}\p{N}_]/u.test(prev);
      if (startsWord && /[\p{L}\p{N}]/u.test(next)) {
        out += ch;
        continue;
      }
    }
    out += /[|{}@[\]()<>#\\*_~]/.test(ch) ? `\\${ch}` : ch;
  }
  return out;
}

/** Characters as LinkedIn's composer counts them (UTF-16 code units, like its 3,000 cap). */
export function linkedinTextLength(text: string): number {
  return text.length;
}

// --- post ids ----------------------------------------------------------------------

/** The public link of a post, from the URN LinkedIn returned. */
export function linkedinPostUrl(urn: string): string {
  return `https://www.linkedin.com/feed/update/${urn}/`;
}

/**
 * The post URN (`urn:li:share:…` / `urn:li:ugcPost:…`) in a URN or a
 * linkedin.com link, or null. An `urn:li:activity:…` (what the address bar
 * shows when you open a post from the feed) is NOT accepted: the API edits
 * and deletes by share/ugcPost URN, which is in the link these tools return.
 */
export function parseLinkedinPostUrn(value: string): string | null {
  let decoded = value.trim();
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // keep the raw value
  }
  const match = /urn:li:(share|ugcPost):(\d{5,25})/.exec(decoded);
  return match ? `urn:li:${match[1]}:${match[2]}` : null;
}

// --- media -------------------------------------------------------------------------

type InitUploadValue = { uploadUrl?: string; image?: string; document?: string };

async function putBinary(
  url: string,
  bytes: Uint8Array,
  headers: Record<string, string>,
  fetchImpl: FetchLike,
): Promise<Response> {
  const res = await fetchImpl(url, {
    method: "PUT",
    headers,
    body: bytes as unknown as RequestInit["body"],
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new LinkedinApiError(
      `LinkedIn didn't accept the upload (HTTP ${res.status}${text ? `: ${text.slice(0, 200)}` : ""}).`,
      res.status,
    );
  }
  return res;
}

/** Upload one image (JPG, PNG or GIF) owned by the member; returns `urn:li:image:…`. */
export async function uploadLinkedinImage(
  auth: LinkedinAuth,
  image: { bytes: Uint8Array; mime: string },
  fetchImpl: FetchLike = fetch,
): Promise<string> {
  const init = await linkedinRequest<{ value?: InitUploadValue }>(
    auth,
    {
      method: "POST",
      path: "/rest/images?action=initializeUpload",
      body: { initializeUploadRequest: { owner: auth.personUrn } },
    },
    fetchImpl,
  );
  const uploadUrl = init.data?.value?.uploadUrl;
  const urn = init.data?.value?.image;
  if (!uploadUrl || !urn) throw new LinkedinApiError("LinkedIn didn't return an image upload address.", 502);
  await putBinary(
    uploadUrl,
    image.bytes,
    { Authorization: `Bearer ${auth.accessToken}`, "Content-Type": image.mime },
    fetchImpl,
  );
  return urn;
}

/** Upload a PDF / PowerPoint / Word document; returns `urn:li:document:…`. */
export async function uploadLinkedinDocument(
  auth: LinkedinAuth,
  document: { bytes: Uint8Array; mime: string },
  fetchImpl: FetchLike = fetch,
): Promise<string> {
  const init = await linkedinRequest<{ value?: InitUploadValue }>(
    auth,
    {
      method: "POST",
      path: "/rest/documents?action=initializeUpload",
      body: { initializeUploadRequest: { owner: auth.personUrn } },
    },
    fetchImpl,
  );
  const uploadUrl = init.data?.value?.uploadUrl;
  const urn = init.data?.value?.document;
  if (!uploadUrl || !urn) {
    throw new LinkedinApiError("LinkedIn didn't return a document upload address.", 502);
  }
  await putBinary(
    uploadUrl,
    document.bytes,
    { Authorization: `Bearer ${auth.accessToken}`, "Content-Type": document.mime },
    fetchImpl,
  );
  return urn;
}

type VideoInitValue = {
  video?: string;
  uploadToken?: string;
  uploadInstructions?: Array<{ uploadUrl?: string; firstByte?: number; lastByte?: number }>;
};

/**
 * Upload an MP4 in LinkedIn's 4 MB parts, finalize it, and wait until LinkedIn
 * has processed it (a post that references an unprocessed video fails).
 * `readPart` returns the bytes [first, last] inclusive, so a large file never
 * sits in memory whole. Returns `urn:li:video:…`.
 */
export async function uploadLinkedinVideo(
  auth: LinkedinAuth,
  video: { size: number; readPart: (first: number, last: number) => Promise<Uint8Array> },
  fetchImpl: FetchLike = fetch,
  options: { pollIntervalMs?: number; maxWaitMs?: number } = {},
): Promise<string> {
  const init = await linkedinRequest<{ value?: VideoInitValue }>(
    auth,
    {
      method: "POST",
      path: "/rest/videos?action=initializeUpload",
      body: {
        initializeUploadRequest: {
          owner: auth.personUrn,
          fileSizeBytes: video.size,
          uploadCaptions: false,
          uploadThumbnail: false,
        },
      },
    },
    fetchImpl,
  );
  const value = init.data?.value;
  const urn = value?.video;
  const parts = value?.uploadInstructions ?? [];
  if (!urn || parts.length === 0) {
    throw new LinkedinApiError("LinkedIn didn't return video upload instructions.", 502);
  }
  const etags: string[] = [];
  for (const part of parts) {
    if (!part.uploadUrl || typeof part.firstByte !== "number" || typeof part.lastByte !== "number") {
      throw new LinkedinApiError("LinkedIn returned an incomplete video upload instruction.", 502);
    }
    const bytes = await video.readPart(part.firstByte, part.lastByte);
    const res = await putBinary(
      part.uploadUrl,
      bytes,
      { "Content-Type": "application/octet-stream" },
      fetchImpl,
    );
    const etag = res.headers.get("etag");
    if (!etag) throw new LinkedinApiError("LinkedIn didn't confirm a video part (no ETag).", 502);
    etags.push(etag);
  }
  await linkedinRequest(
    auth,
    {
      method: "POST",
      path: "/rest/videos?action=finalizeUpload",
      body: {
        finalizeUploadRequest: { video: urn, uploadToken: value?.uploadToken ?? "", uploadedPartIds: etags },
      },
    },
    fetchImpl,
  );

  const interval = options.pollIntervalMs ?? 5_000;
  const deadline = Date.now() + (options.maxWaitMs ?? 240_000);
  for (;;) {
    const status = await linkedinRequest<{ status?: string }>(
      auth,
      { method: "GET", path: `/rest/videos/${encodeURIComponent(urn)}` },
      fetchImpl,
    );
    const state = status.data?.status;
    if (state === "AVAILABLE") return urn;
    if (state === "PROCESSING_FAILED") {
      throw new LinkedinApiError(
        "LinkedIn couldn't process the video. Use an MP4 between 3 seconds and 30 minutes, under 500 MB.",
        422,
      );
    }
    if (Date.now() + interval > deadline) {
      throw new LinkedinApiError(
        "LinkedIn is still processing the video. Nothing was posted — try again in a few minutes.",
        504,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, interval));
  }
}

// --- posts -------------------------------------------------------------------------

export type LinkedinPostContent =
  | { media: { id: string; title?: string; altText?: string } }
  | { multiImage: { images: Array<{ id: string; altText?: string }> } }
  | { article: { source: string; title: string; description?: string; thumbnail?: string } }
  | {
      poll: {
        question: string;
        options: Array<{ text: string }>;
        settings: { duration: "ONE_DAY" | "THREE_DAYS" | "SEVEN_DAYS" | "FOURTEEN_DAYS" };
      };
    };

export type LinkedinVisibility = "PUBLIC" | "CONNECTIONS";

/** The JSON body of a new member post. Pure, so the test pins the shape. */
export function buildLinkedinPostBody(input: {
  author: string;
  text: string;
  visibility: LinkedinVisibility;
  content?: LinkedinPostContent;
  disableReshare?: boolean;
}): Record<string, unknown> {
  return {
    author: input.author,
    commentary: escapeLittleText(input.text),
    visibility: input.visibility,
    distribution: {
      feedDistribution: "MAIN_FEED",
      targetEntities: [],
      thirdPartyDistributionChannels: [],
    },
    lifecycleState: "PUBLISHED",
    isReshareDisabledByAuthor: input.disableReshare === true,
    ...(input.content ? { content: input.content } : {}),
  };
}

/** Publish a post; returns its URN (LinkedIn sends it in `x-restli-id`). */
export async function createLinkedinPost(
  auth: LinkedinAuth,
  input: {
    text: string;
    visibility: LinkedinVisibility;
    content?: LinkedinPostContent;
    disableReshare?: boolean;
  },
  fetchImpl: FetchLike = fetch,
): Promise<string> {
  const res = await linkedinRequest(
    auth,
    {
      method: "POST",
      path: "/rest/posts",
      body: buildLinkedinPostBody({ author: auth.personUrn, ...input }),
    },
    fetchImpl,
  );
  const urn = res.headers.get("x-restli-id") ?? res.headers.get("x-linkedin-id");
  if (!urn) {
    throw new LinkedinApiError(
      "LinkedIn accepted the post but didn't return its id. Check the profile before posting again — it is probably live.",
      502,
    );
  }
  return urn;
}

/** Replace a post's text (the only part LinkedIn lets you change after posting). */
export async function editLinkedinPostText(
  auth: LinkedinAuth,
  urn: string,
  text: string,
  fetchImpl: FetchLike = fetch,
): Promise<void> {
  await linkedinRequest(
    auth,
    {
      method: "POST",
      path: `/rest/posts/${encodeURIComponent(urn)}`,
      restliMethod: "PARTIAL_UPDATE",
      body: { patch: { $set: { commentary: escapeLittleText(text) } } },
    },
    fetchImpl,
  );
}

export async function deleteLinkedinPost(
  auth: LinkedinAuth,
  urn: string,
  fetchImpl: FetchLike = fetch,
): Promise<void> {
  await linkedinRequest(
    auth,
    { method: "DELETE", path: `/rest/posts/${encodeURIComponent(urn)}`, restliMethod: "DELETE" },
    fetchImpl,
  );
}

// --- link previews -----------------------------------------------------------------

export type LinkPreview = { title: string | null; description: string | null; imageUrl: string | null };

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", "#39": "'" };

function decodeEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&([a-z#0-9]+);/gi, (whole, name: string) => ENTITIES[name.toLowerCase()] ?? whole)
    .trim();
}

function metaContent(html: string, names: string[]): string | null {
  for (const name of names) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const patterns = [
      new RegExp(`<meta[^>]+(?:property|name)=["']${escaped}["'][^>]*content=["']([^"']*)["']`, "i"),
      new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${escaped}["']`, "i"),
    ];
    for (const pattern of patterns) {
      const hit = pattern.exec(html)?.[1];
      if (hit && hit.trim()) return decodeEntities(hit);
    }
  }
  return null;
}

/**
 * Read a page's Open Graph tags. LinkedIn builds no preview for API posts
 * ("does not support URL scraping"), so a link card's title, description and
 * thumbnail have to come from us. Pure over the HTML.
 */
export function parseLinkPreview(html: string, pageUrl: string): LinkPreview {
  const title =
    metaContent(html, ["og:title", "twitter:title"]) ??
    (() => {
      const hit = /<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1];
      return hit ? decodeEntities(hit) || null : null;
    })();
  const description = metaContent(html, ["og:description", "twitter:description", "description"]);
  const image = metaContent(html, ["og:image:secure_url", "og:image", "twitter:image"]);
  let imageUrl: string | null = null;
  if (image) {
    try {
      const resolved = new URL(image, pageUrl);
      if (resolved.protocol === "https:" || resolved.protocol === "http:") imageUrl = resolved.toString();
    } catch {
      imageUrl = null;
    }
  }
  return { title, description, imageUrl };
}

const PREVIEW_HEADERS = {
  "User-Agent": "Mozilla/5.0 (compatible; AgentOS-LinkPreview/1.0)",
  Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5",
};

async function readCapped(res: Response, maxBytes: number): Promise<Uint8Array> {
  const reader = res.body?.getReader();
  if (!reader) return new Uint8Array(await res.arrayBuffer()).slice(0, maxBytes);
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (total < maxBytes) {
    const { done, value } = await reader.read();
    if (done || !value) break;
    chunks.push(value);
    total += value.length;
  }
  await reader.cancel().catch(() => undefined);
  const out = new Uint8Array(Math.min(total, maxBytes));
  let offset = 0;
  for (const chunk of chunks) {
    const take = Math.min(chunk.length, out.length - offset);
    out.set(chunk.subarray(0, take), offset);
    offset += take;
    if (offset >= out.length) break;
  }
  return out;
}

/** Fetch a page and read its preview; null fields when the page can't be read. */
export async function fetchLinkPreview(url: string, fetchImpl: FetchLike = fetch): Promise<LinkPreview> {
  try {
    const res = await fetchImpl(url, {
      method: "GET",
      headers: PREVIEW_HEADERS,
      redirect: "follow",
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok || !/html/i.test(res.headers.get("content-type") ?? "html")) {
      return { title: null, description: null, imageUrl: null };
    }
    const html = new TextDecoder().decode(await readCapped(res, 512 * 1024));
    return parseLinkPreview(html, res.url || url);
  } catch {
    return { title: null, description: null, imageUrl: null };
  }
}

const THUMBNAIL_TYPES = new Set(["image/jpeg", "image/png", "image/gif"]);

/** Download a preview image (JPG/PNG/GIF, ≤ 5 MB); null when unusable. */
export async function fetchThumbnail(
  url: string,
  fetchImpl: FetchLike = fetch,
): Promise<{ bytes: Uint8Array; mime: string } | null> {
  try {
    const res = await fetchImpl(url, {
      method: "GET",
      headers: { "User-Agent": PREVIEW_HEADERS["User-Agent"], Accept: "image/*" },
      redirect: "follow",
      signal: AbortSignal.timeout(10_000),
    });
    const mime = (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    if (!res.ok || !THUMBNAIL_TYPES.has(mime)) return null;
    const limit = 5 * 1024 * 1024;
    const bytes = await readCapped(res, limit + 1);
    if (bytes.length > limit || bytes.length === 0) return null;
    return { bytes, mime };
  } catch {
    return null;
  }
}
