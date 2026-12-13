import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, openAsBlob } from "node:fs";
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
import { promisify } from "node:util";

import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { loadEnv } from "../config.js";
import type { WorkspaceScope } from "../workspace-scope.js";
import { callAgentOsApi } from "../tool-http.js";
import { resolveContainedWorkspacePath } from "./common.js";
import {
  TIKTOK_MAX_CAPTION_UNITS,
  TIKTOK_PRIVACY_LEVELS,
  TIKTOK_VIDEO_TYPES,
  TiktokApiError,
  describeTiktokFailReason,
  fetchTiktokPostStatus,
  fetchTiktokUser,
  initTiktokDirectPost,
  initTiktokInboxUpload,
  listTiktokVideos,
  queryTiktokCreatorInfo,
  tiktokCaptionProblem,
  tiktokPostKey,
  tiktokProfileUrl,
  tiktokVideoProblem,
  tiktokVideoUrl,
  type FetchLike,
  type TiktokAuth,
  type TiktokCreatorInfo,
  type TiktokPostStatus,
  type TiktokPrivacyLevel,
  type TiktokVideoFacts,
} from "./tiktok-api.js";

/** TikTok direct posts use an independent member-facing form. The tool
 * creates it and ends normally; the member chooses settings and submits a
 * separate authenticated request. Draft uploads run when authorized in chat.
 * Old settings helpers remain only for compatibility tests and old records. */

export const TIKTOK_ACCOUNT_TOOL_ID = "tiktok_account";
export const TIKTOK_VIDEOS_TOOL_ID = "tiktok_videos";
export const TIKTOK_POST_TOOL_ID = "tiktok_post";
export const TIKTOK_DRAFT_TOOL_ID = "tiktok_draft";
export const TIKTOK_POST_STATUS_TOOL_ID = "tiktok_post_status";

export const TIKTOK_SYSTEM_PROMPT = [
  "## TikTok",
  "You post to the TikTok account connected to you, through TikTok's official API. What it offers is narrow; stay inside it and say plainly what it can't do.",
  "1. `tiktok_post` prepares the posting card in web chat and returns a link for other surfaces. End your turn. The person chooses visibility, comments, Duet, Stitch and commercial disclosure on the form and publishes there. No post is sent and no run is suspended while the form is open. Never fill these choices on their behalf.",
  "2. `tiktok_draft` sends the video to the person's TikTok inbox instead; they open the notification in the TikTok app and finish the post there. Use it when they want TikTok's own sounds, effects or editing, or when TikTok won't take a direct post.",
  `3. Write the caption for the person to review: up to ${TIKTOK_MAX_CAPTION_UNITS} characters, #hashtags and @mentions work. Never add an Agent OS name, link, logo, watermark or promotional line to the video or the caption: TikTok forbids it.`,
  "4. Set `ai_generated` to true when the video shows realistic AI-generated or AI-altered people, places or events. Ask if you can't tell.",
  "5. Show the person the finished video before you ask to post it, and only post footage they have the rights to. Don't repost content copied from other platforms.",
  "6. After posting, TikTok processes and reviews the video: a few minutes usually, sometimes longer. `tiktok_post_status` tells where it is; don't check in a loop. A link exists only once a public post is live.",
  "7. Until TikTok has finished its audit of Agent OS, a post made here is visible only to the person themselves, and TikTok refuses unless their account is set to private at that moment. If a post fails for that reason, say exactly that and offer `tiktok_draft`.",
  "8. `tiktok_account` reads the profile and its counts; `tiktok_videos` lists the PUBLIC videos with views, likes, comments and shares. Private and friends-only videos don't show up there. Report the numbers as they are.",
  "9. What TikTok's API can't do for this account: read, answer or moderate comments; messages; editing or deleting a posted video; photo posts; adding TikTok sounds; scheduling inside TikTok. To post at a set time, set up a task with `task_manage`; the task prepares a form for the person to finish, rather than publishing unattended.",
  "10. If a post fails part-way or unclearly, don't post again: check `tiktok_post_status` with the publish id first. Never post the same video twice.",
].join("\n");

// --- shared ------------------------------------------------------------------------

type ToolContext =
  | {
      agent?: { agentId?: unknown; toolCallId?: unknown };
      requestContext?: { get?: (key: string) => unknown };
    }
  | undefined;

/** This call's id, which the approval for it is recorded under. */
function toolCallIdOf(context: unknown): string | null {
  const id = (context as ToolContext)?.agent?.toolCallId;
  return typeof id === "string" && id ? id : null;
}

/**
 * The agent whose TikTok connection to use. The slug bound at resolve time
 * (these tools are AGENT_SCOPED) wins, so a delegated run posts to the account
 * of the agent that owns the tools, never its caller's.
 */
export function tiktokAgentSlug(context: unknown): string | null {
  const ctx = context as ToolContext;
  const bound = ctx?.requestContext?.get?.("agent_slug");
  if (typeof bound === "string" && bound.trim()) return bound.trim();
  const slug = ctx?.agent?.agentId;
  return typeof slug === "string" && slug.trim() ? slug.trim() : null;
}

const CONNECT_HINT =
  "Call `request_connection` with lane 'tiktok' to show the TikTok card so the person can sign in, then end your turn.";

type TokenFetch = (agentSlug: string) => Promise<TiktokAuth>;

async function controlPlane(path: string, body: Record<string, unknown>): Promise<Response> {
  const env = loadEnv();
  if (!env.agentOsApiUrl) throw new Error("The control plane isn't configured on this agent computer.");
  return callAgentOsApi(`${env.agentOsApiUrl}${path}`, env.gatewaySecret, { tenantId: env.tenantId, ...body }, { timeoutMs: 15_000 });
}

/** Pull the agent's TikTok token from the control plane — per call, never stored. */
export const fetchTiktokAuth: TokenFetch = async (agentSlug) => {
  let res: Response;
  try {
    res = await controlPlane("/api/runtime/tiktok/token", { agentSlug });
  } catch (err) {
    throw new Error(`Couldn't reach Agent OS for the TikTok sign-in: ${err instanceof Error ? err.message : String(err)}`);
  }
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (res.ok && body && typeof body.accessToken === "string" && typeof body.openId === "string") {
    return {
      accessToken: body.accessToken,
      openId: body.openId,
      username: typeof body.username === "string" ? body.username : null,
      displayName: typeof body.displayName === "string" ? body.displayName : null,
    };
  }
  const reason = body && typeof body.error === "string" ? body.error : `HTTP ${res.status}`;
  if (res.status === 404) throw new Error(`This agent isn't connected to TikTok yet. ${CONNECT_HINT}`);
  if (res.status === 409) throw new Error(`${reason} ${CONNECT_HINT}`);
  throw new Error(`Couldn't get the TikTok sign-in: ${reason}`);
};

/** What the person chose on the approval card for one post. */
export type TiktokPostSettings = {
  privacyLevel: TiktokPrivacyLevel;
  allowComment: boolean;
  allowDuet: boolean;
  allowStitch: boolean;
  /** Commercial content disclosure: promoting themselves or their own business. */
  yourBrand: boolean;
  /** Commercial content disclosure: promoting another brand or a third party. */
  brandedContent: boolean;
  /** The caption as the person left it on the card. */
  caption: string;
};

type SettingsFetch = (agentSlug: string, key: string, toolCallId: string | null) => Promise<TiktokPostSettings | null>;

export function parseTiktokPostSettings(value: unknown): TiktokPostSettings | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (typeof v.privacyLevel !== "string" || !(TIKTOK_PRIVACY_LEVELS as readonly string[]).includes(v.privacyLevel)) return null;
  if (typeof v.caption !== "string") return null;
  return {
    privacyLevel: v.privacyLevel as TiktokPrivacyLevel,
    allowComment: v.allowComment === true,
    allowDuet: v.allowDuet === true,
    allowStitch: v.allowStitch === true,
    yourBrand: v.yourBrand === true,
    brandedContent: v.brandedContent === true,
    caption: v.caption,
  };
}

/**
 * The settings the person saved on the approval card for THIS approval, or
 * null when there are none. The control plane hands them out once, and only
 * for an approval that was really approved: an earlier post with the same
 * video and caption can't lend its settings to a later one.
 */
export const fetchTiktokPostSettings: SettingsFetch = async (agentSlug, key, toolCallId) => {
  const res = await controlPlane("/api/runtime/tiktok/post-settings", { agentSlug, key, ...(toolCallId ? { toolCallId } : {}) });
  if (res.status === 404) return null;
  const body = (await res.json().catch(() => null)) as { settings?: unknown; error?: string } | null;
  if (!res.ok) throw new Error(`Couldn't read the post's settings from Agent OS: ${body?.error ?? `HTTP ${res.status}`}`);
  return parseTiktokPostSettings(body?.settings);
};

type VideoProbe = (absPath: string) => Promise<TiktokVideoFacts | null>;

const execFileAsync = promisify(execFile);

function fraction(value: string | undefined): number | null {
  if (!value) return null;
  const [n, d] = value.split("/").map(Number);
  if (!Number.isFinite(n) || n === undefined) return null;
  const rate = d && Number.isFinite(d) && d !== 0 ? n / d : n;
  return rate > 0 ? rate : null;
}

/** Size, length and frame rate of a video file, via ffprobe (in the agent computer image). Best effort. */
export const probeTiktokVideo: VideoProbe = async (absPath) => {
  try {
    const { stdout } = await execFileAsync(
      "ffprobe",
      [
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "stream=width,height,avg_frame_rate:stream_side_data=rotation:stream_tags=rotate:format=duration",
        "-of",
        "json",
        absPath,
      ],
      { timeout: 20_000 },
    );
    const parsed = JSON.parse(stdout) as {
      streams?: Array<{
        width?: number;
        height?: number;
        avg_frame_rate?: string;
        tags?: { rotate?: string };
        side_data_list?: Array<{ rotation?: number }>;
      }>;
      format?: { duration?: string };
    };
    const stream = parsed.streams?.[0];
    if (!stream?.width || !stream.height) return null;
    const rotation = Math.abs(Number(stream.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? stream.tags?.rotate ?? 0));
    const sideways = rotation % 180 === 90;
    return {
      width: sideways ? stream.height : stream.width,
      height: sideways ? stream.width : stream.height,
      seconds: Math.round(Number(parsed.format?.duration ?? 0)),
      fps: fraction(stream.avg_frame_rate),
    };
  } catch {
    return null;
  }
};

type WorkspaceVideo = Awaited<ReturnType<typeof workspaceVideo>>;

// Browsers seek by range. Verify a large clip once per file version rather
// than hashing it again for each seek. Authorization is checked before this
// helper on every call, and a file-backed Blob fails reads after mutation.
const verifiedVideos = new Map<string, { version: string; sha256: string }>();
export async function reviewedVideo(file: WorkspaceVideo, expectedSha256?: string): Promise<Blob> {
  const info = await stat(file.abs, { bigint: true });
  const version = [info.dev, info.ino, info.size, info.ctimeNs].join(":");
  const blob = await openAsBlob(file.abs, { type: file.mime });
  if (blob.size !== file.size) throw new Error("The video changed. Prepare a new posting form.");
  if (!expectedSha256) return blob;
  const cached = verifiedVideos.get(file.abs);
  let digest = cached?.version === version ? cached.sha256 : null;
  if (!digest) {
    const hash = createHash("sha256");
    for await (const chunk of blob.stream()) hash.update(chunk);
    digest = hash.digest("hex");
  }
  if (digest !== expectedSha256) throw new Error("The video changed. Prepare a new posting form.");
  // Confirm the version didn't change between stat and opening the Blob,
  // including on a cache hit. Later changes are detected by the Blob itself.
  const after = await stat(file.abs, { bigint: true });
  if (after.dev !== info.dev || after.ino !== info.ino || after.ctimeNs !== info.ctimeNs) {
    throw new Error("The video changed. Prepare a new posting form.");
  }
  verifiedVideos.set(file.abs, { version, sha256: digest });
  if (verifiedVideos.size > 128) verifiedVideos.delete(verifiedVideos.keys().next().value!);
  return blob;
}

export async function stageTiktokVideo(slug: string, video: Blob, reserve = controlPlane, put: FetchLike = fetch): Promise<string> {
  const reservation = await reserve("/api/runtime/tiktok/media", { agentSlug: slug, contentType: video.type });
  if (!reservation.ok) throw new Error("Could not prepare the video transfer. Nothing was sent to TikTok.");
  const { uploadUrl, videoUrl } = await reservation.json() as { uploadUrl: string; videoUrl: string };
  const response = await put(uploadUrl, {
    method: "PUT", headers: { "If-None-Match": "*", "Content-Type": video.type }, body: video, redirect: "error",
    signal: AbortSignal.timeout(30 * 60_000),
  });
  if (!response.ok) throw new Error("Could not save the reviewed video for TikTok. Nothing was posted.");
  return videoUrl;
}

let stageVideo = stageTiktokVideo;
let formCreate = controlPlane;
let tokenFetch: TokenFetch = fetchTiktokAuth;
let settingsFetch: SettingsFetch = fetchTiktokPostSettings;
let apiFetch: FetchLike = (url, init) => fetch(url, init);
let videoProbe: VideoProbe = probeTiktokVideo;
let pauseFn: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Tests swap the control-plane calls, TikTok's HTTP, ffprobe and the waits for fakes. */
export function setTiktokTestHooks(
  hooks: {
    stageVideo?: typeof stageTiktokVideo;
    formCreate?: typeof controlPlane;
    tokenFetch?: TokenFetch;
    settingsFetch?: SettingsFetch;
    fetch?: FetchLike;
    probe?: VideoProbe;
    pause?: (ms: number) => Promise<void>;
  } | null,
): void {
  stageVideo = hooks?.stageVideo ?? stageTiktokVideo;
  formCreate = hooks?.formCreate ?? controlPlane;
  tokenFetch = hooks?.tokenFetch ?? fetchTiktokAuth;
  settingsFetch = hooks?.settingsFetch ?? fetchTiktokPostSettings;
  apiFetch = hooks?.fetch ?? ((url, init) => fetch(url, init));
  videoProbe = hooks?.probe ?? probeTiktokVideo;
  pauseFn = hooks?.pause ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
}

async function authFor(context: unknown, toolId: string): Promise<{ slug: string; auth: TiktokAuth }> {
  const slug = tiktokAgentSlug(context);
  if (!slug) throw new Error(`${toolId} could not tell which agent is calling, so it can't pick the TikTok account.`);
  return { slug, auth: await tokenFetch(slug) };
}

function agentRoot(agentSlug: string): string {
  return join(loadEnv().root, "agents", agentSlug);
}

let rootFor: (agentSlug: string) => string = agentRoot;

/** Tests point workspace paths at a temp dir. */
export function setTiktokWorkspaceRoot(fn: ((agentSlug: string) => string) | null): void {
  rootFor = fn ?? agentRoot;
}

export async function workspaceVideo(agentSlug: string, path: string, scope?: WorkspaceScope): Promise<{ abs: string; size: number; mime: string }> {
  const mime = TIKTOK_VIDEO_TYPES[extname(path).toLowerCase()];
  if (!mime) throw new Error("TikTok takes MP4, MOV or WebM video. Export the video as MP4 (H.264) first.");
  const abs = resolveContainedWorkspacePath(rootFor(agentSlug), path, scope);
  const info = await stat(abs).catch(() => null);
  if (!info?.isFile()) throw new Error(`No file at \`${path}\`. Paths are relative to your workspace.`);
  if (info.size === 0) throw new Error(`\`${path}\` is empty.`);
  const sizeProblem = tiktokVideoProblem(null, info.size, null);
  if (sizeProblem) throw new Error(sizeProblem);
  return { abs, size: info.size, mime };
}

/**
 * What the file was when the agent asked to post it. The person approves a
 * video by its path; if the bytes at that path change before the tool runs (a
 * background command re-encoding in place, another task rendering to the same
 * name), it is no longer the video they were asked about.
 *
 * Noted once per TOOL CALL, in `onInputAvailable`: Mastra calls that hook
 * with the call's id when the model asks for the call, before the approval
 * card, and again when an approved call resumes. So does it call the
 * approval check, which is why the note can't be made there (it would be
 * rewritten with the changed file a moment before the tool compared against
 * it). The first note for a call is the one that stays.
 *
 * Kept on disk, not in memory: an approval often comes after this agent
 * computer has slept and started again, and a check that a restart switches
 * off would be off most of the time it matters.
 */
type Fingerprint = { size: number; sha256: string; at: number };
const MAX_REMEMBERED = 200;
const REMEMBER_MS = 14 * 24 * 60 * 60 * 1000;

let askedFile: string | null = null;

/** Tests keep the remembered files in a temp dir. */
export function setTiktokAskedFile(path: string | null): void {
  askedFile = path;
}

function askedPath(): string {
  return askedFile ?? join(loadEnv().root, "data", "tiktok-asked.json");
}

// One read-change-write at a time (this process is the only writer).
let askedQueue: Promise<unknown> = Promise.resolve();

function withAsked<T>(change: (asked: Record<string, Fingerprint>) => T): Promise<T> {
  const run = askedQueue.then(async () => {
    const path = askedPath();
    let asked: Record<string, Fingerprint> = {};
    try {
      const parsed = JSON.parse(await readFile(path, "utf8")) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) asked = parsed as Record<string, Fingerprint>;
    } catch {
      // No file yet, or an unreadable one: start empty.
    }
    const before = JSON.stringify(asked);
    const result = change(asked);
    const after = JSON.stringify(asked);
    if (after !== before) {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(`${path}.tmp`, after);
      await rename(`${path}.tmp`, path);
    }
    return result;
  });
  askedQueue = run.catch(() => undefined);
  return run;
}

async function fingerprint(abs: string, size: number): Promise<Fingerprint> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(abs)) hash.update(chunk as Buffer);
  return { size, sha256: hash.digest("hex"), at: Date.now() };
}

/**
 * Note the file as it is when the agent asks for the call. Never rewritten
 * for the same call. Never throws: a file that couldn't be noted is posted
 * unchecked rather than not at all, and a missing file fails in the tool with
 * its own message.
 */
export async function noteTiktokVideo(options: unknown): Promise<void> {
  try {
    const o = (options ?? {}) as { agent_slug?: unknown; toolCallId?: unknown; input?: unknown };
    const slug = typeof o.agent_slug === "string" ? o.agent_slug.trim() : "";
    const toolCallId = typeof o.toolCallId === "string" ? o.toolCallId : "";
    const path = (o.input as { video?: unknown } | null | undefined)?.video;
    if (!slug || !toolCallId || typeof path !== "string" || !path) return;
    const id = `${slug}:${toolCallId}`;
    if (await withAsked((asked) => Boolean(asked[id]))) return;
    const file = await workspaceVideo(slug, path);
    const print = await fingerprint(file.abs, file.size);
    await withAsked((asked) => {
      // A second announcement of the same call (its resume) raced this one.
      if (asked[id]) return;
      asked[id] = print;
      const cutoff = Date.now() - REMEMBER_MS;
      for (const [key, entry] of Object.entries(asked)) {
        if (!entry || typeof entry.at !== "number" || entry.at < cutoff) delete asked[key];
      }
      const keys = Object.keys(asked).sort((a, b) => (asked[a]?.at ?? 0) - (asked[b]?.at ?? 0));
      for (const key of keys.slice(0, Math.max(0, keys.length - MAX_REMEMBERED))) delete asked[key];
    });
  } catch {
    // See above.
  }
}

/**
 * Refuse when the file is not the one that was noted for this call. A call
 * nothing was noted for (no call id, or the note couldn't be written) passes.
 */
async function assertSameVideo(agentSlug: string, toolCallId: string | null, file: { abs: string; size: number }): Promise<string | undefined> {
  if (!toolCallId) return;
  const id = `${agentSlug}:${toolCallId}`;
  const before = await withAsked((asked) => {
    const entry = asked[id];
    delete asked[id];
    return entry ?? null;
  }).catch(() => null);
  if (!before) return;
  const now = before.size === file.size ? await fingerprint(file.abs, file.size) : null;
  if (!now || now.sha256 !== before.sha256) {
    throw new Error(
      "The video file changed after you asked to post it, so it is not the video the person was asked about. Nothing was sent to TikTok. Show them the current video and ask again.",
    );
  }
  return before.sha256;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function withReconnect(error: unknown): Error {
  if (error instanceof TiktokApiError && error.needsReconnect) return new Error(`${error.message} ${CONNECT_HINT}`);
  return error instanceof Error ? error : new Error(String(error));
}

const PRIVACY_WORDS: Record<TiktokPrivacyLevel, string> = {
  PUBLIC_TO_EVERYONE: "everyone",
  MUTUAL_FOLLOW_FRIENDS: "friends",
  FOLLOWER_OF_CREATOR: "followers",
  SELF_ONLY: "only the account's owner",
};

const STATUS_WORDS: Record<string, string> = {
  PROCESSING_UPLOAD: "TikTok is still processing the video.",
  PROCESSING_DOWNLOAD: "TikTok is still fetching the video.",
  SEND_TO_USER_INBOX: "The draft is in the person's TikTok inbox, waiting for them to finish it in the TikTok app.",
  PUBLISH_COMPLETE: "TikTok has published the post.",
  FAILED: "TikTok failed the post.",
};

function statusNote(status: TiktokPostStatus): string {
  if (status.status === "FAILED") return describeTiktokFailReason(status.failReason);
  return STATUS_WORDS[status.status] ?? `TikTok reports the status ${status.status}.`;
}

/** Ask a few times, a few seconds apart: most posts settle within a minute. */
async function settle(auth: TiktokAuth, publishId: string, done: (status: TiktokPostStatus) => boolean): Promise<TiktokPostStatus> {
  let status: TiktokPostStatus = { status: "PROCESSING_UPLOAD", failReason: null, postIds: [] };
  for (let i = 0; i < 6; i += 1) {
    await pauseFn(i === 0 ? 3_000 : 8_000);
    try {
      status = await fetchTiktokPostStatus(auth, publishId, apiFetch);
    } catch {
      continue; // the post exists; a failed status read is not a failed post
    }
    if (done(status)) break;
  }
  return status;
}

// --- tiktok_account ----------------------------------------------------------------

export const tiktokAccountTool = createTool({
  id: TIKTOK_ACCOUNT_TOOL_ID,
  description:
    "Which TikTok account the agent posts to: its name, username, bio, link, and its followers, following, likes and video counts. Also says what the agent can and can't do on TikTok.",
  inputSchema: z.object({}),
  outputSchema: z.object({
    displayName: z.string(),
    username: z.string().nullable(),
    url: z.string().nullable(),
    bio: z.string(),
    verified: z.boolean(),
    followers: z.number().nullable(),
    following: z.number().nullable(),
    likes: z.number().nullable(),
    videos: z.number().nullable(),
    canDo: z.array(z.string()),
    cannotDo: z.array(z.string()),
  }),
  execute: async (_input, context) => {
    const { auth } = await authFor(context, TIKTOK_ACCOUNT_TOOL_ID);
    const user = await fetchTiktokUser(auth, apiFetch).catch((error) => {
      throw withReconnect(error);
    });
    const username = user.username ?? auth.username;
    return {
      displayName: user.display_name ?? auth.displayName ?? "",
      username: username ?? null,
      url: tiktokProfileUrl(username),
      bio: user.bio_description ?? "",
      verified: user.is_verified === true,
      followers: user.follower_count ?? null,
      following: user.following_count ?? null,
      likes: user.likes_count ?? null,
      videos: user.video_count ?? null,
      canDo: [
        "post a video after the person approves it on TikTok's posting screen",
        "send a video to the person's TikTok inbox as a draft",
        "read the profile's counts and the public videos' views, likes, comments and shares",
      ],
      cannotDo: [
        "read, answer or moderate comments, or read or send messages",
        "edit or delete a posted video",
        "post photos, add TikTok sounds, or schedule inside TikTok",
        "see private or friends-only videos",
      ],
    };
  },
});

// --- tiktok_videos -----------------------------------------------------------------

export const tiktokVideosTool = createTool({
  id: TIKTOK_VIDEOS_TOOL_ID,
  description:
    "The connected TikTok account's PUBLIC videos, newest first, with views, likes, comments, shares, caption, length, link and post time. Private and friends-only videos are not included (TikTok's API doesn't return them).",
  inputSchema: z.object({
    limit: z.number().int().min(1).max(60).nullish().describe("How many videos, newest first. Default 20."),
  }),
  outputSchema: z.object({
    videos: z.array(
      z.object({
        id: z.string(),
        url: z.string().nullable(),
        caption: z.string(),
        postedAt: z.string().nullable(),
        seconds: z.number().nullable(),
        views: z.number(),
        likes: z.number(),
        comments: z.number(),
        shares: z.number(),
      }),
    ),
    more: z.boolean(),
    note: z.string(),
  }),
  execute: async ({ limit }, context) => {
    const { auth } = await authFor(context, TIKTOK_VIDEOS_TOOL_ID);
    const wanted = limit ?? 20;
    const videos: Array<Awaited<ReturnType<typeof listTiktokVideos>>["videos"][number]> = [];
    let cursor: number | null = null;
    let more = false;
    try {
      // At most three pages of twenty.
      for (let page = 0; page < 3 && videos.length < wanted; page += 1) {
        const result = await listTiktokVideos(auth, { cursor, maxCount: Math.min(20, wanted - videos.length) }, apiFetch);
        videos.push(...result.videos);
        cursor = result.cursor;
        more = result.hasMore;
        if (!result.hasMore) break;
      }
    } catch (error) {
      throw withReconnect(error);
    }
    return {
      videos: videos.slice(0, wanted).map((video) => ({
        id: String(video.id ?? ""),
        url: video.share_url ?? null,
        caption: video.video_description ?? video.title ?? "",
        postedAt: video.create_time ? new Date(video.create_time * 1000).toISOString() : null,
        seconds: video.duration ?? null,
        views: video.view_count ?? 0,
        likes: video.like_count ?? 0,
        comments: video.comment_count ?? 0,
        shares: video.share_count ?? 0,
      })),
      more,
      note: "Public videos only. Counts are as TikTok reports them now.",
    };
  },
});

// --- tiktok_post -------------------------------------------------------------------

export const tiktokPostInput = z.object({
  video: z.string().min(1).describe("Workspace path of the video to post (MP4, MOV or WebM)."),
  caption: z
    .string()
    .describe(`The caption, with any #hashtags and @mentions. Up to ${TIKTOK_MAX_CAPTION_UNITS} characters. The person can edit it on the posting form.`),
  ai_generated: z
    .boolean()
    .describe("True when the video shows realistic AI-generated or AI-altered content; TikTok then labels it as AI-generated."),
  cover_timestamp_ms: z.number().int().min(0).nullish().describe("Which moment of the video to use as its cover, in milliseconds. Default: the first frame."),
});

export type TiktokPostInput = z.infer<typeof tiktokPostInput>;

/** What is wrong with the arguments before anyone is asked to approve, or null. */
export function tiktokPostProblem(input: { video: string; caption?: string | null }): string | null {
  if (!TIKTOK_VIDEO_TYPES[extname(input.video).toLowerCase()]) {
    return "TikTok takes MP4, MOV or WebM video. Export the video as MP4 (H.264) first.";
  }
  return input.caption ? tiktokCaptionProblem(input.caption) : null;
}

/**
 * The person's choices against what TikTok allows this account right now.
 * TikTok's rules: the visibility must be one TikTok offered; an interaction
 * the account has switched off stays off; branded content can't be private.
 */
export function tiktokSettingsProblem(settings: TiktokPostSettings, creator: TiktokCreatorInfo): string | null {
  const options = creator.privacy_level_options ?? [];
  if (!options.includes(settings.privacyLevel)) {
    return "TikTok no longer offers the chosen visibility for this account. Prepare a new posting form so the person can choose from the current options.";
  }
  if (settings.brandedContent && settings.privacyLevel === "SELF_ONLY") {
    return "Branded content can't be posted as visible only to the owner. Prepare a new posting form so the person can choose another visibility.";
  }
  return tiktokCaptionProblem(settings.caption);
}

const NO_SETTINGS =
  "This post wasn't approved on TikTok's posting screen, so nothing was sent to TikTok. TikTok requires the person to choose there who can see the post and whether to allow comments, Duet and Stitch. " +
  "Ask them to open this conversation in Agent OS on the web and approve the post on the card.";

export async function runTiktokPost(slug: string, auth: TiktokAuth, input: TiktokPostInput, toolCallId: string | null = null, chosenSettings?: TiktokPostSettings, expectedSha256?: string, scope?: WorkspaceScope) {
  const file = await workspaceVideo(slug, input.video, scope);
  const notedHash = await assertSameVideo(slug, toolCallId, file);
  const video = await reviewedVideo(file, expectedSha256 ?? notedHash);
  const settings = chosenSettings ?? await settingsFetch(slug, tiktokPostKey({ video: input.video, caption: input.caption }), toolCallId);
  if (!settings) throw new Error(NO_SETTINGS);

  // TikTok asks for creator info fresh at posting time, not as the card saw it.
  let creator: TiktokCreatorInfo;
  try {
    creator = await queryTiktokCreatorInfo(auth, apiFetch);
  } catch (error) {
    throw withReconnect(error);
  }
  const settingsProblem = tiktokSettingsProblem(settings, creator);
  if (settingsProblem) throw new Error(settingsProblem);
  const videoProblem = tiktokVideoProblem(await videoProbe(file.abs), file.size, creator.max_video_post_duration_sec ?? null);
  if (videoProblem) throw new Error(videoProblem);

  const videoUrl = await stageVideo(slug, video);
  let started: { publishId: string };
  try {
    started = await initTiktokDirectPost(
      auth,
      {
        videoUrl,
        postInfo: {
          title: settings.caption,
          privacy_level: settings.privacyLevel,
          // An interaction the account has switched off stays off whatever was ticked.
          disable_comment: !settings.allowComment || creator.comment_disabled === true,
          disable_duet: !settings.allowDuet || creator.duet_disabled === true,
          disable_stitch: !settings.allowStitch || creator.stitch_disabled === true,
          brand_content_toggle: settings.brandedContent,
          brand_organic_toggle: settings.yourBrand,
          is_aigc: input.ai_generated,
          ...(input.cover_timestamp_ms !== undefined && input.cover_timestamp_ms !== null
            ? { video_cover_timestamp_ms: input.cover_timestamp_ms }
            : {}),
        },
      },
      apiFetch,
    );
  } catch (error) {
    throw withReconnect(error);
  }

  const status = await settle(auth, started.publishId, (s) => s.status === "PUBLISH_COMPLETE" || s.status === "FAILED");
  if (status.status === "FAILED") {
    throw new Error(`${describeTiktokFailReason(status.failReason)} Nothing was posted (publish id ${started.publishId}).`);
  }
  const postId = status.postIds[0] ?? null;
  return {
    publishId: started.publishId,
    status: status.status,
    visibleTo: PRIVACY_WORDS[settings.privacyLevel],
    caption: settings.caption,
    url: postId ? tiktokVideoUrl(auth.username, postId) : null,
    profileUrl: tiktokProfileUrl(auth.username),
    note:
      status.status === "PUBLISH_COMPLETE"
        ? postId
          ? "Posted. The link works once TikTok has finished reviewing the video."
          : "Posted. TikTok gives a link only for a public post, after its review; the person can see it on their profile."
        : "Sent to TikTok, which is still processing it. It usually shows on the profile within a few minutes; check `tiktok_post_status` later rather than posting again.",
  };
}

export const tiktokPostTool = createTool({
  id: TIKTOK_POST_TOOL_ID,
  description: "Prepare a TikTok posting form for a workspace video. Shows a form in web chat and returns its link. Nothing is published by this tool. The person opens the form to choose visibility, comments, Duet, Stitch and commercial disclosure, edit the caption and publish. Share the link outside web chat and end your turn. Use tiktok_draft to send a draft for completion in the TikTok app instead.",
  inputSchema: tiktokPostInput,
  outputSchema: z.object({ status: z.literal("form_ready"), url: z.string(), note: z.string() }),
  execute: async (input, context) => {
    const problem = tiktokPostProblem(input);
    if (problem) throw new Error(problem);
    const { slug, auth } = await authFor(context, TIKTOK_POST_TOOL_ID);
    const file = await workspaceVideo(slug, input.video);
    const print = await fingerprint(file.abs, file.size);
    const res = await formCreate("/api/runtime/tiktok/post-forms", { agentSlug: slug, input, videoSha256: print.sha256, accountOpenId: auth.openId });
    const body = await res.json() as { url?: string; error?: string };
    if (!res.ok || !body.url) throw new Error(body.error ?? "Could not prepare the TikTok posting form.");
    return { status: "form_ready" as const, url: body.url, note: "Nothing has been posted. The posting card is ready in web chat. On other surfaces share its link. Finish your turn; no agent run waits for this form." };
  },
});

// --- tiktok_draft ------------------------------------------------------------------

export const tiktokDraftInput = z.object({
  video: z.string().min(1).describe("Workspace path of the video to send (MP4, MOV or WebM)."),
});

export async function runTiktokDraft(
  slug: string,
  auth: TiktokAuth,
  input: z.infer<typeof tiktokDraftInput>,
  toolCallId: string | null = null,
) {
  const file = await workspaceVideo(slug, input.video);
  const expectedHash = await assertSameVideo(slug, toolCallId, file);
  const video = await reviewedVideo(file, expectedHash);
  const videoProblem = tiktokVideoProblem(await videoProbe(file.abs), file.size, null);
  if (videoProblem) throw new Error(videoProblem);
  const videoUrl = await stageVideo(slug, video);
  let started: { publishId: string };
  try {
    started = await initTiktokInboxUpload(auth, { videoUrl }, apiFetch);
  } catch (error) {
    throw withReconnect(error);
  }
  const status = await settle(auth, started.publishId, (s) => s.status !== "PROCESSING_UPLOAD" && s.status !== "PROCESSING_DOWNLOAD");
  if (status.status === "FAILED") {
    throw new Error(`${describeTiktokFailReason(status.failReason)} No draft was sent (publish id ${started.publishId}).`);
  }
  return {
    publishId: started.publishId,
    status: status.status,
    note:
      status.status === "SEND_TO_USER_INBOX" || status.status === "PUBLISH_COMPLETE"
        ? "The draft is in the person's TikTok inbox. They open the notification in the TikTok app, add sounds or edits if they like, choose the settings and post it there."
        : "Sent to TikTok, which is still processing it. The person will get a notification in the TikTok app when the draft is ready.",
  };
}

export const tiktokDraftTool = createTool({
  id: TIKTOK_DRAFT_TOOL_ID,
  description:
    "Send a video from the workspace to the connected account's TikTok inbox as a draft. The person opens the notification in the TikTok app and finishes the post there: sounds, effects, caption and who can see it. Asks the person first. TikTok keeps at most five drafts waiting.",
  inputSchema: tiktokDraftInput,
  outputSchema: z.object({ publishId: z.string(), status: z.string(), note: z.string() }),
  onInputAvailable: noteTiktokVideo,
  execute: async (input, context) => {
    const problem = tiktokPostProblem({ video: input.video });
    if (problem) throw new Error(problem);
    const { slug, auth } = await authFor(context, TIKTOK_DRAFT_TOOL_ID);
    return runTiktokDraft(slug, auth, input, toolCallIdOf(context));
  },
});

// --- tiktok_post_status ------------------------------------------------------------

export const tiktokPostStatusTool = createTool({
  id: TIKTOK_POST_STATUS_TOOL_ID,
  description:
    "Where a TikTok post or draft stands, by the publish id `tiktok_post` or `tiktok_draft` returned: still processing, in the person's inbox, published, or failed and why. A link is returned only for a public post that is live.",
  inputSchema: z.object({ publish_id: z.string().min(1).max(200) }),
  outputSchema: z.object({
    publishId: z.string(),
    status: z.string(),
    url: z.string().nullable(),
    note: z.string(),
  }),
  execute: async ({ publish_id }, context) => {
    const { auth } = await authFor(context, TIKTOK_POST_STATUS_TOOL_ID);
    let status: TiktokPostStatus;
    try {
      status = await fetchTiktokPostStatus(auth, publish_id, apiFetch);
    } catch (error) {
      throw withReconnect(error);
    }
    const postId = status.postIds[0] ?? null;
    return {
      publishId: publish_id,
      status: status.status,
      url: postId ? tiktokVideoUrl(auth.username, postId) : null,
      note: statusNote(status),
    };
  },
});
