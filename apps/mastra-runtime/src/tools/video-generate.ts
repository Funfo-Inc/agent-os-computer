import { createTool } from "@mastra/core/tools";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, extname, join } from "node:path";
import { z } from "zod";

import { uploadChannelMedia } from "../channel-media.js";
import { assertSharedKeyUsable, callingAgentSlug } from "../shared-key-policy.js";
import { resolveFfmpeg } from "./browser-record.js";
import { isRecord, resolveContainedWorkspacePath } from "./common.js";
import { loadAttachment, parseChatAttachments, type ChatAttachment } from "./gpt-image.js";
import { displayedPictureSize, extractFrame, probeMedia, runFfmpeg, uploadVideoForChat } from "./media-common.js";
import { resolveAgentRoot } from "./video-merge-audio.js";

// Text / images / clips → a generated video, written to the agent's
// workspace and shown in chat.
//
// ByteDance's Seedance 2.5 on BytePlus ModelArk's own video API (through
// OpenRouter until runtime 0.275.0) — an async task, not a chat completion:
// `POST /contents/generations/tasks` answers with a task id, the task is
// polled until it settles, and the mp4 is downloaded from the signed link the
// finished task carries (the link lasts 24 hours, the task 7 days).
// Single-lane like the image tool: it reads the BYTEPLUS_API_KEY secret and
// nothing else. The key only ever travels to the ModelArk host, never to the
// download link.
//
// Inputs reach the model as URLs, never bytes: frames and references must be
// public HTTPS links the provider fetches itself. The runtime has no bucket
// credentials, so each input goes through the channel-media lane's public
// variant (`uploadChannelMedia(..., { publicUrl: true })`) — the HMAC
// capability URL LINE outbound delivery already uses. Every input is checked
// on disk first, so nothing is published for a request that would be refused.
//
// What the API does and does not do — read from BytePlus's Seedance 2.5
// tutorial, its create-task and get-task references, its model list and its
// pricing page on 2026-11-13. None of it has run against a live account yet:
//   - 4–30 s; 480p, 720p or 1080p (1080p is 10-bit HEVC, the others 8-bit);
//     six aspect ratios; native audio (on by default); first and last frame
//     images; image, video and audio references; editing an existing clip.
//   - Frames and references are separate modes that BytePlus will not mix,
//     so the tool refuses the mix before anything is uploaded.
//   - With a first frame the ratio must be `adaptive`: the clip takes the
//     picture's shape, and any other value fails after the task is queued.
//     The tool sends `adaptive` and refuses an `aspectRatio` that disagrees
//     with the picture. A last frame needs a first frame.
//   - References carry a task type. `reference` makes a new shot guided by
//     them, at the requested length and shape. `edit` changes the clip itself
//     and must be sent with `adaptive` and `duration: -1`. The tool always
//     names the type: left on `auto`, BytePlus picks one from the prompt and
//     fails the task when the rest of the request does not fit it. `extend`
//     is not exposed: the docs do not say whether its `duration` is the
//     length added or the length of the result.
//   - `seed` is a documented create parameter, but no Seedance 2.5 example
//     sends one. It is sent when asked for.
//   - Uploaded pictures and clips that show a real person's face are refused.
//   - Billing is by tokens, (input video seconds + output seconds) × width ×
//     height × 24 / 1024, and only for a render that succeeds. The finished
//     task reports the tokens; the dollar figure the tool adds is BytePlus's
//     list price on the date above, so it is an estimate.

export const VIDEO_GENERATE_TOOL_ID = "video_generate";
export const SEEDANCE_MODEL = "dreamina-seedance-2-5-260628";

/** Seedance 2.5 is served from this region only, and a key belongs to one region. */
const BYTEPLUS_TASKS_API = "https://ark.ap-southeast.bytepluses.com/api/v3/contents/generations/tasks";

export const VIDEO_RESOLUTIONS = ["480p", "720p", "1080p"] as const;
export const VIDEO_ASPECT_RATIOS = ["16:9", "4:3", "1:1", "3:4", "9:16", "21:9"] as const;
export const VIDEO_TASKS = ["reference", "edit"] as const;
const MIN_DURATION_SECONDS = 4;
const MAX_DURATION_SECONDS = 30;
const DEFAULT_DURATION_SECONDS = 5;
/** How far a first frame's shape may sit from a requested `aspectRatio` and still count as that shape. */
const ASPECT_TOLERANCE = 0.03;

/**
 * BytePlus's list price in USD per million tokens (2026-11-13): cheaper per
 * token when the request carries a video, because that video's seconds are
 * billed too.
 */
const LIST_PRICE_PER_MILLION_TOKENS = {
  standard: { withoutVideo: 10.7, withVideo: 6.4 },
  "1080p": { withoutVideo: 11.7, withVideo: 7.0 },
} as const;

/** Seedance's prompt is free text; this keeps one call bounded. */
const MAX_PROMPT_CHARS = 5_000;
/** Reference counts kept to Seedance 2.5's documented per-kind limits. */
const MAX_REFERENCE_IMAGES = 30;
const MAX_REFERENCE_VIDEOS = 10;
const MAX_REFERENCE_AUDIO = 10;
const IMAGE_LIMIT_BYTES = 30 * 1024 * 1024;
/** BytePlus takes 200 MB; this is what the public upload lane is asked to carry. */
const VIDEO_LIMIT_BYTES = 50 * 1024 * 1024;
const AUDIO_LIMIT_BYTES = 15 * 1024 * 1024;
/** A reference clip or sound must run 2–30 s, and each kind 30 s in total. */
const MIN_REFERENCE_SECONDS = 2;
const MAX_REFERENCE_SECONDS = 30;
/** A clip to edit must run at least this long. */
const MIN_EDIT_SECONDS = 4;
/** The frame rates BytePlus accepts in a reference clip; anything else is re-timed. */
const MIN_REFERENCE_FPS = 24;
const MAX_REFERENCE_FPS = 60;
/** Far above any 30 s clip; stops a wrong link from filling the box. */
const MAX_DOWNLOAD_BYTES = 512 * 1024 * 1024;

/** A 720p, 30 s render takes minutes; past this the job is handed back by id. */
const DEFAULT_MAX_WAIT_MS = 12 * 60 * 1000;
const DEFAULT_POLL_INTERVAL_MS = 10_000;
/** Consecutive network / 5xx / 429 polls tolerated before the wait gives up. */
const MAX_POLL_MISSES = 3;
const REQUEST_TIMEOUT_MS = 60 * 1000;
const DOWNLOAD_TIMEOUT_MS = 5 * 60 * 1000;
let polling = { intervalMs: DEFAULT_POLL_INTERVAL_MS, maxWaitMs: DEFAULT_MAX_WAIT_MS };

/** Test hook: poll without the production cadence; no argument restores it. */
export function setVideoPollingForTest(next?: { intervalMs: number; maxWaitMs: number }): void {
  polling = next ?? { intervalMs: DEFAULT_POLL_INTERVAL_MS, maxWaitMs: DEFAULT_MAX_WAIT_MS };
}

const IMAGE_MIME = new Set(["image/png", "image/jpeg", "image/webp"]);
const MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/x-m4a",
  ".aac": "audio/aac",
  ".ogg": "audio/ogg",
  ".opus": "audio/ogg",
};
const EXT_BY_MIME: Record<string, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/webp": ".webp",
  "video/mp4": ".mp4",
  "video/quicktime": ".mov",
  "video/webm": ".webm",
  "audio/mpeg": ".mp3",
  "audio/wav": ".wav",
  "audio/x-wav": ".wav",
  "audio/x-m4a": ".m4a",
  "audio/mp4": ".m4a",
  "audio/aac": ".aac",
  "audio/ogg": ".ogg",
};

type MediaKind = "image" | "video" | "audio";
const KIND_LABEL: Record<MediaKind, string> = { image: "an image", video: "a video", audio: "an audio file" };
/** BytePlus's own task states. */
type JobStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled" | "expired";
const VIDEO_MODES = ["text-to-video", "image-to-video", "reference-to-video", "video-edit"] as const;
type Mode = (typeof VIDEO_MODES)[number];

export const videoGenerateTool = createTool({
  id: VIDEO_GENERATE_TOOL_ID,
  description:
    "Generate a video with ByteDance's Seedance 2.5 (on BytePlus) and save it as an .mp4 in the agent's own workspace; the finished clip is shown in chat automatically — never paste paths or links into your reply for that. Four ways to drive it: TEXT-TO-VIDEO (a prompt alone); IMAGE-TO-VIDEO (`firstFrame`, and optionally `lastFrame` — the shot starts on / ends on that picture, and the clip takes the first picture's shape, so crop the picture first when the clip must be another shape; pass a VIDEO as `firstFrame` and the shot starts from that clip's last frame, which is how you continue a clip, or a video as `lastFrame` to lead into that clip's opening frame); REFERENCE-TO-VIDEO (`referenceImages` for characters, products, style; `referenceVideos` for motion or camera work to imitate; `referenceAudio` for music or a voice to follow — a new shot guided by them; name them in the prompt as @Image 1, @Video 1, @Audio 1, in the order given); VIDEO EDIT (`referenceVideos` with `videoTask: \"edit\"` — the prompt says what to add, remove, replace or restyle in the clip, and the result keeps the clip's length and shape). Frames and references cannot be combined in one call. Every input is a workspace path or a chat attachment's drive_object_id or exact filename. The service refuses pictures and clips that show a real person's face. `duration` 4–30 s (default 5), `resolution` 480p, 720p (default) or 1080p, `aspectRatio` 16:9 (default), 9:16, 1:1, 4:3, 3:4, or 21:9 for text and references. Native audio (ambience, effects, speech in the prompt's quotes) is generated by default; `generateAudio: false` for a silent clip. A render takes from under a minute to several; if it outlasts the wait the result says `pending` with a `jobId` — call again with that `jobId` (plus the same `workspacePath`, if you chose one) to collect it (nothing is billed twice); an error after submitting also names the `jobId` — collect that rather than starting over. A 1080p clip is 10-bit HEVC, which some browsers and apps cannot play: make an H.264 copy with video_edit `convert` when it has to play everywhere. Requires the BYTEPLUS_API_KEY key (Settings → Keychain) of a BytePlus account with Seedance 2.5 activated. BytePlus bills that account by length and resolution — at list price about $0.10 per second at 480p, $0.23 at 720p and $0.57 at 1080p; a clip passed in as a reference or to edit is billed for its length too — and nothing for a render that fails.",
  inputSchema: z.object({
    prompt: z
      .string()
      .max(MAX_PROMPT_CHARS)
      .optional()
      .describe(
        "The shot: subject and action, setting, camera (framing, movement, lens), lighting, style, mood, pacing; any spoken line in quotes with who says it; what must NOT appear. With references, say what each is for and name it as @Image 1, @Video 1, @Audio 1 (numbered in the order given). For an edit, say what to add, remove, replace or restyle. Required unless jobId is given.",
      ),
    firstFrame: z
      .string()
      .optional()
      .describe(
        "Picture the shot STARTS on (workspace path, or chat attachment drive_object_id / filename). The clip takes this picture's shape. A video here means: start from that clip's LAST frame — use it to continue a clip.",
      ),
    lastFrame: z
      .string()
      .optional()
      .describe("Picture the shot ENDS on; needs `firstFrame` too. A video here means: end on that clip's FIRST frame — a bridge into it."),
    referenceImages: z
      .array(z.string().min(1))
      .max(MAX_REFERENCE_IMAGES)
      .optional()
      .describe("Up to 30 images of characters, products, places, or a style to stay true to (PNG/JPEG/WebP, under 30 MB each). Not combinable with frames."),
    referenceVideos: z
      .array(z.string().min(1))
      .max(MAX_REFERENCE_VIDEOS)
      .optional()
      .describe(
        "Up to 10 clips, each 2–30 s and under 50 MB, 30 s in total: motion or camera work to imitate in a new shot, or — with `videoTask: \"edit\"` — the clip to change. Not combinable with frames.",
      ),
    referenceAudio: z
      .array(z.string().min(1))
      .max(MAX_REFERENCE_AUDIO)
      .optional()
      .describe("Up to 10 sounds, each 2–30 s and under 15 MB, 30 s in total: music to cut to, or a voice to follow. Not combinable with frames."),
    videoTask: z
      .enum(VIDEO_TASKS)
      .optional()
      .describe(
        "What `referenceVideos` are for. `reference` (default): a NEW shot that borrows their motion, camera work or look; `duration` and `aspectRatio` apply. `edit`: change the clip itself as the prompt says; the clip must run 4–30 s, the result keeps its length and shape, and `duration` and `aspectRatio` cannot be set.",
      ),
    duration: z
      .number()
      .int()
      .min(MIN_DURATION_SECONDS)
      .max(MAX_DURATION_SECONDS)
      .optional()
      .describe("Length in seconds, 4–30 (default 5). Longer costs more. Not with `videoTask: \"edit\"`."),
    resolution: z
      .enum(VIDEO_RESOLUTIONS)
      .optional()
      .describe("480p (drafts, under half the price of 720p), 720p (default), or 1080p (about two and a half times the price of 720p; 10-bit HEVC)."),
    aspectRatio: z
      .enum(VIDEO_ASPECT_RATIOS)
      .optional()
      .describe(
        "16:9 (default), 9:16 (stories, reels), 1:1, 4:3, 3:4, or 21:9 — for text and references. With `firstFrame` the clip takes the picture's shape: leave this out, or crop the picture to this shape first. With video references and no value, the service picks the shape from them.",
      ),
    generateAudio: z
      .boolean()
      .optional()
      .describe("Generate native sound — ambience, effects, speech written in the prompt (default true). False for a silent clip you will score yourself."),
    seed: z
      .number()
      .int()
      .min(0)
      .max(2_147_483_647)
      .optional()
      .describe("Fix the seed to re-run a prompt with small changes and keep the rest of the shot similar."),
    workspacePath: z
      .string()
      .optional()
      .describe("Workspace-relative output path, e.g. 'videos/launch-teaser.mp4' (.mp4 is enforced). Defaults to 'videos/<timestamp>-<prompt words>.mp4'. Parent folders are created."),
    jobId: z
      .string()
      .optional()
      .describe("Collect a job an earlier call reported as pending. Pass it alone (plus workspacePath if you want one); every other input is ignored."),
  }),
  outputSchema: z.object({
    // "pending": still rendering after the wait — call again with job_id.
    status: z.enum(["completed", "pending"]),
    job_id: z.string(),
    // Workspace-relative path of the mp4 (null while pending).
    workspace_path: z.string().nullable(),
    // Chat serving path — null while pending or when the display upload failed.
    video_path: z.string().nullable(),
    model: z.string(),
    mode: z.enum(VIDEO_MODES).nullable(),
    duration_seconds: z.number().nullable(),
    resolution: z.string().nullable(),
    aspect_ratio: z.string().nullable(),
    audio: z.boolean().nullable(),
    // What BytePlus bills the render in, as the finished job reports it.
    tokens: z.number().nullable(),
    // Those tokens at BytePlus's list price: an estimate, null when it cannot be told.
    estimated_cost_usd: z.number().nullable(),
    note: z.string(),
  }),
  execute: async (input, context) => {
    const apiKey = process.env.BYTEPLUS_API_KEY?.trim();
    if (!apiKey) throw new Error(missingKeyMessage());
    assertSharedKeyUsable("byteplus", callingAgentSlug(context));
    const agentRoot = resolveAgentRoot(context, VIDEO_GENERATE_TOOL_ID);
    const signal = abortSignalOf(context);

    if (input.jobId?.trim()) {
      const jobId = input.jobId.trim();
      if (!/^[\w-]{4,128}$/.test(jobId)) {
        throw new Error(`"${jobId}" is not a video job id — pass the job_id a pending video_generate result reported.`);
      }
      return await settle(apiKey, {
        jobId,
        output: resolveOutput(agentRoot, input.workspacePath, ""),
        signal,
        summary: { mode: null, duration: null, resolution: null, aspectRatio: null, audio: null },
        videoInput: null,
      });
    }

    const prompt = input.prompt?.trim() ?? "";
    if (!prompt) {
      throw new Error("Describe the shot in `prompt` — it is required for a new video (only a jobId call may omit it).");
    }
    const frameRefs = { first: input.firstFrame?.trim() || null, last: input.lastFrame?.trim() || null };
    const hasFrames = Boolean(frameRefs.first || frameRefs.last);
    const references = {
      image: (input.referenceImages ?? []).map((r) => r.trim()).filter(Boolean),
      video: (input.referenceVideos ?? []).map((r) => r.trim()).filter(Boolean),
      audio: (input.referenceAudio ?? []).map((r) => r.trim()).filter(Boolean),
    };
    const hasReferences = references.image.length + references.video.length + references.audio.length > 0;
    if (hasFrames && hasReferences) {
      throw new Error(
        "Frames and references cannot be combined: the service makes a shot from frames or from references, not both. Pick one route — firstFrame/lastFrame to pin how the shot starts or ends, or reference images/videos/audio to steer it.",
      );
    }
    if (frameRefs.last && !frameRefs.first) {
      throw new Error(
        "`lastFrame` needs a `firstFrame`: the service makes a shot from a starting picture, or from a starting and an ending picture, but not from an ending picture alone. Add the picture the shot starts on.",
      );
    }
    const editing = input.videoTask === "edit";
    if (editing && references.video.length === 0) {
      throw new Error("`videoTask: \"edit\"` needs the clip to change in `referenceVideos`.");
    }
    if (editing && (input.duration !== undefined || input.aspectRatio !== undefined)) {
      throw new Error(
        "An edit keeps the clip's own length and shape, so `duration` and `aspectRatio` cannot be set with `videoTask: \"edit\"`. To edit less of the clip, trim it first (video_edit `trim`); to change its shape, convert the result (video_edit `convert`).",
      );
    }

    const duration = editing ? null : input.duration ?? DEFAULT_DURATION_SECONDS;
    const resolution = input.resolution ?? "720p";
    const generateAudio = input.generateAudio ?? true;
    // A frame or a clip carries its own shape: with a frame the service allows
    // nothing else, and forcing 16:9 onto a portrait reference clip would crop
    // it. Text and image references default to 16:9.
    const aspectRatio =
      hasFrames || editing ? null : input.aspectRatio ?? (references.video.length > 0 ? null : "16:9");
    const mode: Mode = hasFrames
      ? "image-to-video"
      : editing
        ? "video-edit"
        : hasReferences
          ? "reference-to-video"
          : "text-to-video";
    // Settled before submitting: a path the workspace refuses must fail while
    // nothing is billed, not after the render finished.
    const output = resolveOutput(agentRoot, input.workspacePath, prompt);

    const ffmpeg = resolveFfmpeg();
    const attachments = parseChatAttachments(context?.requestContext?.get?.("attachments"));
    const scratch = await mkdtemp(join(tmpdir(), "video-generate-"));
    let jobId: string;
    try {
      const inputs = new InputStager(agentRoot, attachments, scratch, ffmpeg?.path ?? null);
      // Every input is prepared and checked on disk first: nothing is
      // published, and nothing submitted, for a request that would be refused.
      const staged: Array<{ file: PreparedInput; type: "image_url" | "video_url" | "audio_url"; role: string }> = [];
      if (frameRefs.first) {
        const file = await inputs.frame(frameRefs.first, "last");
        if (input.aspectRatio) assertFrameShape(file.ref, inputs.pictureSize(file), input.aspectRatio);
        staged.push({ file, type: "image_url", role: "first_frame" });
      }
      if (frameRefs.last) {
        staged.push({ file: await inputs.frame(frameRefs.last, "first"), type: "image_url", role: "last_frame" });
      }
      for (const ref of references.image) {
        staged.push({ file: await inputs.reference(ref, "image"), type: "image_url", role: "reference_image" });
      }
      const clips: PreparedInput[] = [];
      for (const ref of references.video) {
        clips.push(await inputs.reference(ref, "video", editing ? MIN_EDIT_SECONDS : MIN_REFERENCE_SECONDS));
      }
      assertTotalSeconds("clips", clips);
      const sounds: PreparedInput[] = [];
      for (const ref of references.audio) sounds.push(await inputs.reference(ref, "audio"));
      assertTotalSeconds("sounds", sounds);
      for (const file of clips) staged.push({ file, type: "video_url", role: "reference_video" });
      for (const file of sounds) staged.push({ file, type: "audio_url", role: "reference_audio" });

      const content: Array<Record<string, unknown>> = [{ type: "text", text: prompt }];
      for (const item of staged) {
        content.push({ type: item.type, [item.type]: { url: await inputs.publish(item.file) }, role: item.role });
      }
      const body: Record<string, unknown> = {
        model: SEEDANCE_MODEL,
        content,
        resolution,
        ratio: aspectRatio ?? "adaptive",
        duration: duration ?? -1,
        generate_audio: generateAudio,
        watermark: false,
      };
      // Named, never left on `auto`: BytePlus would pick a task from the
      // prompt and fail the job when the rest of the request does not fit it.
      if (hasReferences) body.omni_reference_task_type = editing ? "edit" : "reference";
      if (input.seed !== undefined) body.seed = input.seed;

      jobId = await submitJob(apiKey, body);
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }

    return await settle(apiKey, {
      jobId,
      output,
      signal,
      summary: { mode, duration, resolution, aspectRatio, audio: generateAudio },
      videoInput: references.video.length > 0,
    });
  },
});

function missingKeyMessage(): string {
  const moved = process.env.OPENROUTER_API_KEY?.trim()
    ? " The OpenRouter key on this agent computer no longer covers video generation."
    : "";
  return `video_generate needs a BytePlus API key (BYTEPLUS_API_KEY), and this agent computer has none.${moved} Video generation runs on BytePlus and is billed to that BytePlus account. Tell the person: the agent computer's owner or an admin creates an API key in the BytePlus ModelArk console (region ap-southeast-1), activates Dreamina Seedance 2.5 there, and adds the key under Settings → Keychain → BytePlus. Then retry.`;
}

// --- inputs -------------------------------------------------------------------

/** One input, ready on disk in a format the service accepts, not yet published. */
type PreparedInput = {
  /** The name the agent gave it, for messages. */
  ref: string;
  path: string;
  mimeType: string;
  /** Running time of a clip or a sound. */
  seconds: number | null;
};

/**
 * Turns the agent's input names (workspace paths, chat attachments) into
 * public HTTPS URLs the provider can fetch, in two steps: prepare each one on
 * disk — converting where the service's accepted formats demand it (a frame
 * taken from a clip, a webm reference re-muxed as mp4, an ogg sound as mp3) —
 * then publish it.
 */
class InputStager {
  private counter = 0;

  constructor(
    private readonly agentRoot: string,
    private readonly attachments: ChatAttachment[],
    private readonly scratch: string,
    private readonly ffmpegPath: string | null,
  ) {}

  /** An image for a frame slot; a video yields its first or last frame. */
  async frame(ref: string, fromVideo: "first" | "last"): Promise<PreparedInput> {
    const file = await this.load(ref);
    if (file.kind === "video") {
      const ffmpeg = this.requireFfmpeg("take a frame from a video");
      const png = this.tempPath(".png");
      try {
        await extractFrame(ffmpeg, file.path, png, fromVideo);
      } catch (error) {
        throw new Error(`Could not take the ${fromVideo} frame of "${ref}": ${(error as Error).message}`);
      }
      return { ref, path: png, mimeType: "image/png", seconds: null };
    }
    if (file.kind !== "image") {
      throw new Error(`"${ref}" is ${file.mimeType}; a frame must be an image (PNG/JPEG/WebP) or a video to take a frame from.`);
    }
    return await this.image(file, ref);
  }

  /** A reference of the given kind, in a format the service accepts. */
  async reference(ref: string, want: MediaKind, minSeconds = MIN_REFERENCE_SECONDS): Promise<PreparedInput> {
    const file = await this.load(ref);
    if (file.kind !== want) {
      throw new Error(`"${ref}" is ${file.mimeType}, not ${KIND_LABEL[want]} — put it in the reference list for its kind.`);
    }
    if (want === "image") return await this.image(file, ref);

    const ffmpeg = this.requireFfmpeg(`check a reference ${want}`);
    const info = probeMedia(ffmpeg, file.path);
    const seconds = info.durationSeconds;
    if (!seconds) throw new Error(`"${ref}" does not look like a readable ${want} file.`);
    if (seconds < minSeconds || seconds > MAX_REFERENCE_SECONDS) {
      const what = minSeconds === MIN_EDIT_SECONDS ? "a clip to edit" : `a reference ${want}`;
      throw new Error(
        `"${ref}" runs ${seconds.toFixed(1)} s; ${what} must run ${minSeconds}–${MAX_REFERENCE_SECONDS} s. Trim it first (video_edit action "trim").`,
      );
    }
    if (want === "video") {
      let path = file.path;
      // The service takes 24–60 fps; a screen recording or a GIF-like clip
      // outside that is re-timed rather than refused.
      const retime =
        info.fps === null ? null : info.fps < MIN_REFERENCE_FPS ? MIN_REFERENCE_FPS : info.fps > MAX_REFERENCE_FPS ? MAX_REFERENCE_FPS : null;
      if (file.mimeType !== "video/mp4" || retime !== null) {
        path = this.tempPath(".mp4");
        await runFfmpeg(ffmpeg, [
          "-i", file.path,
          ...(retime !== null ? ["-r", String(retime)] : []),
          "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p",
          "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart",
          path,
        ]);
      }
      if ((await stat(path)).size > VIDEO_LIMIT_BYTES) {
        throw new Error(`"${ref}" is larger than the 50 MB limit for a reference clip — trim it or lower its resolution first.`);
      }
      return { ref, path, mimeType: "video/mp4", seconds };
    }
    let path = file.path;
    let mimeType = file.mimeType;
    if (mimeType !== "audio/mpeg" && mimeType !== "audio/wav") {
      path = this.tempPath(".mp3");
      await runFfmpeg(ffmpeg, ["-i", file.path, "-vn", "-c:a", "libmp3lame", "-b:a", "192k", path]);
      mimeType = "audio/mpeg";
    }
    if ((await stat(path)).size > AUDIO_LIMIT_BYTES) {
      throw new Error(`"${ref}" is larger than the 15 MB limit for a reference sound.`);
    }
    return { ref, path, mimeType, seconds };
  }

  /** A prepared picture's width and height as displayed, or null when this box cannot read them. */
  pictureSize(file: PreparedInput): { width: number; height: number } | null {
    return this.ffmpegPath ? displayedPictureSize(this.ffmpegPath, file.path) : null;
  }

  /** Upload through the channel-media lane and hand back its public URL. */
  async publish(file: PreparedInput): Promise<string> {
    const upload = await uploadChannelMedia(await readFile(file.path), file.mimeType, { publicUrl: true });
    if (!upload?.publicUrl) {
      throw new Error(
        `Could not make "${file.ref}" reachable by the video service: inputs travel as public links this agent computer mints through its control plane, and that failed (the public media link signing may not be configured). Text-only generation still works.`,
      );
    }
    return upload.publicUrl;
  }

  private async image(file: StagedFile, ref: string): Promise<PreparedInput> {
    if (!IMAGE_MIME.has(file.mimeType)) {
      throw new Error(`"${ref}" is ${file.mimeType}; images must be PNG, JPEG, or WebP. Convert it first (e.g. \`magick in.heic out.jpg\`).`);
    }
    if ((await stat(file.path)).size > IMAGE_LIMIT_BYTES) {
      throw new Error(`"${ref}" is larger than the 30 MB limit for an image input.`);
    }
    return { ref, path: file.path, mimeType: file.mimeType, seconds: null };
  }

  /** Resolve a name to a file on disk: a chat attachment (downloaded) or a workspace path. */
  private async load(ref: string): Promise<StagedFile> {
    const attachment = this.attachments.find(
      (item) => item.drive_object_id === ref || item.filename.toLowerCase() === ref.toLowerCase(),
    );
    if (attachment) {
      const file = await loadAttachment(attachment);
      const mimeType = normalizeMime(file.mimeType, attachment.filename);
      const path = this.tempPath(EXT_BY_MIME[mimeType] ?? (extname(attachment.filename) || ".bin"));
      await writeFile(path, file.bytes);
      return { path, mimeType, kind: kindOf(mimeType) };
    }
    const abs = resolveContainedWorkspacePath(this.agentRoot, ref);
    const mimeType = MIME_BY_EXT[extname(ref).toLowerCase()];
    if (!mimeType) {
      throw new Error(
        `Cannot tell what "${ref}" is from its extension — use an image (.png/.jpg/.webp), a video (.mp4/.mov/.webm), or audio (.mp3/.wav/.m4a).`,
      );
    }
    try {
      const info = await stat(abs);
      if (info.isDirectory()) throw new Error(`"${ref}" is a directory, not a file.`);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        throw new Error(
          `No file at workspace path "${ref}". Paths are relative to the agent's workspace root — list the directory first, or name a chat attachment by its drive_object_id or filename.`,
        );
      }
      throw error;
    }
    return { path: abs, mimeType, kind: kindOf(mimeType) };
  }

  private tempPath(ext: string): string {
    this.counter += 1;
    return join(this.scratch, `input-${this.counter}${ext}`);
  }

  private requireFfmpeg(purpose: string): string {
    if (!this.ffmpegPath) {
      throw new Error(`This agent computer has no ffmpeg, so it cannot ${purpose}.`);
    }
    return this.ffmpegPath;
  }
}

type StagedFile = { path: string; mimeType: string; kind: MediaKind | null };

function normalizeMime(mimeType: string, filename: string): string {
  const mime = mimeType.trim().toLowerCase();
  if (mime && mime !== "application/octet-stream") return mime === "image/jpg" ? "image/jpeg" : mime;
  return MIME_BY_EXT[extname(filename).toLowerCase()] ?? mime;
}

function kindOf(mimeType: string): MediaKind | null {
  if (mimeType.startsWith("image/")) return "image";
  if (mimeType.startsWith("video/")) return "video";
  if (mimeType.startsWith("audio/")) return "audio";
  return null;
}

/**
 * A shot that starts on a picture takes the picture's shape, whatever
 * `aspectRatio` says. Asking for one shape and paying for another is the
 * mistake this stops; a picture whose size cannot be read is let through.
 */
export function assertFrameShape(
  ref: string,
  size: { width: number; height: number } | null,
  aspectRatio: (typeof VIDEO_ASPECT_RATIOS)[number],
): void {
  if (!size) return;
  const [across, down] = aspectRatio.split(":").map(Number) as [number, number];
  if (Math.abs(size.width / size.height / (across / down) - 1) <= ASPECT_TOLERANCE) return;
  throw new Error(
    `"${ref}" is ${size.width}×${size.height}, not ${aspectRatio}, and a shot that starts on a picture takes that picture's shape. Crop the picture to ${aspectRatio} first (for example \`magick in.png -gravity center -crop ${aspectRatio} +repage out.png\`), or leave \`aspectRatio\` out to keep the picture's shape. Nothing was generated or billed.`,
  );
}

/** Each kind of timed reference may run 30 s in total. */
function assertTotalSeconds(kind: "clips" | "sounds", files: PreparedInput[]): void {
  const total = files.reduce((sum, file) => sum + (file.seconds ?? 0), 0);
  // Container durations carry a few hundredths of slack.
  if (total <= MAX_REFERENCE_SECONDS + 0.1) return;
  throw new Error(
    `The reference ${kind} run ${total.toFixed(1)} s together, and the service takes ${MAX_REFERENCE_SECONDS} s of ${kind} in total. Trim them${kind === "clips" ? ' (video_edit action "trim")' : ""} or pass fewer.`,
  );
}

// --- BytePlus calls ---------------------------------------------------------------

async function submitJob(apiKey: string, body: Record<string, unknown>): Promise<string> {
  const response = await bytePlusFetch(BYTEPLUS_TASKS_API, apiKey, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(describeBytePlusFailure(response.status, detail));
  }
  const job = (await response.json().catch(() => null)) as unknown;
  if (!isRecord(job) || typeof job.id !== "string" || !/^[\w-]{4,128}$/.test(job.id)) {
    throw new Error("The video service accepted the request but returned no job id.");
  }
  return job.id;
}

type SettleOptions = {
  jobId: string;
  output: { rel: string; abs: string };
  signal: AbortSignal | undefined;
  summary: {
    mode: Mode | null;
    duration: number | null;
    resolution: string | null;
    aspectRatio: string | null;
    audio: boolean | null;
  };
  /** Whether the request carried a clip, which changes the price. Null when collecting by id. */
  videoInput: boolean | null;
};

/** Poll the job to a terminal state, then download, save, and display it. */
async function settle(apiKey: string, opts: SettleOptions) {
  const { jobId, summary } = opts;
  const base = {
    job_id: jobId,
    model: SEEDANCE_MODEL,
    mode: summary.mode,
    duration_seconds: summary.duration,
    resolution: summary.resolution,
    aspect_ratio: summary.aspectRatio,
    audio: summary.audio,
  };
  const { intervalMs, maxWaitMs } = polling;
  const deadline = Date.now() + maxWaitMs;
  const { rel, abs } = opts.output;
  let job: PolledJob;
  let misses = 0;
  for (;;) {
    try {
      job = await pollJob(apiKey, jobId);
      misses = 0;
      if (isTerminal(job.status)) break;
    } catch (error) {
      // One flaky poll in a 12-minute wait must not strand a billed render.
      if (!(error instanceof TransientServiceError) || ++misses >= MAX_POLL_MISSES) throw withJobId(error, jobId);
    }
    if (Date.now() + intervalMs > deadline) {
      return {
        ...base,
        status: "pending" as const,
        workspace_path: null,
        video_path: null,
        tokens: null,
        estimated_cost_usd: null,
        note: `Still rendering after ${Math.round(maxWaitMs / 60_000)} minutes. Call video_generate again with jobId "${jobId}" (plus the same workspacePath, if you chose one) to collect it — the job keeps running and is not billed twice.`,
      };
    }
    await sleep(intervalMs, opts.signal, jobId);
  }
  if (job.status !== "succeeded") {
    throw new Error(describeJobFailure(job.status, job.errorCode, job.errorMessage));
  }

  try {
    const bytes = await downloadVideo(jobId, job.videoUrl);
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, bytes);
  } catch (error) {
    throw withJobId(error, jobId);
  }
  const videoPath = await uploadVideoForChat(abs, VIDEO_GENERATE_TOOL_ID);
  const resolution = job.resolution ?? summary.resolution;
  const notes = [
    videoPath
      ? "The video is displayed to the user in chat automatically — no need to paste the path or a link. Watch it critically before you hand it over."
      : `The video is saved at '${rel}' but could not be uploaded for chat display — share it with drive_upload.`,
  ];
  if (summary.resolution && job.resolution && job.resolution !== summary.resolution) {
    notes.push(`The service rendered it at ${job.resolution}, not the ${summary.resolution} asked for.`);
  }
  if (resolution === "1080p") {
    notes.push("A 1080p clip is 10-bit HEVC, which some browsers and apps cannot play — if it does not play for the person, make an H.264 copy with video_edit `convert`.");
  }
  return {
    ...base,
    status: "completed" as const,
    duration_seconds: job.duration ?? summary.duration,
    resolution,
    aspect_ratio: job.ratio ?? summary.aspectRatio,
    workspace_path: rel,
    video_path: videoPath,
    tokens: job.tokens,
    estimated_cost_usd: estimateCostUsd(job.tokens, resolution, opts.videoInput),
    note: notes.join(" "),
  };
}

/** A render's tokens at BytePlus's list price, or null when the price cannot be told. */
export function estimateCostUsd(tokens: number | null, resolution: string | null, videoInput: boolean | null): number | null {
  if (tokens === null || resolution === null || videoInput === null) return null;
  const prices = LIST_PRICE_PER_MILLION_TOKENS[resolution === "1080p" ? "1080p" : "standard"];
  const usd = (tokens / 1_000_000) * (videoInput ? prices.withVideo : prices.withoutVideo);
  return Math.round(usd * 100) / 100;
}

type PolledJob = {
  status: JobStatus;
  errorCode: string | null;
  errorMessage: string | null;
  tokens: number | null;
  videoUrl: string | null;
  /** What the service says it rendered; null when it does not say. */
  resolution: string | null;
  ratio: string | null;
  duration: number | null;
};

const JOB_STATUSES = new Set<string>(["queued", "running", "succeeded", "failed", "cancelled", "expired"]);

async function pollJob(apiKey: string, jobId: string): Promise<PolledJob> {
  const response = await bytePlusFetch(`${BYTEPLUS_TASKS_API}/${encodeURIComponent(jobId)}`, apiKey, { method: "GET" });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    if (response.status === 404) {
      throw new Error(
        `The video service has no job "${jobId}" for this key — it may be older than the 7 days a job is kept, or the id is wrong.`,
      );
    }
    const message = describeBytePlusFailure(response.status, detail);
    throw response.status === 429 || response.status >= 500 ? new TransientServiceError(message) : new Error(message);
  }
  const job = (await response.json().catch(() => null)) as unknown;
  if (!isRecord(job)) throw new Error(`The video service returned an unreadable status for job "${jobId}".`);
  // A state this code does not know is treated as still running: the wait
  // ends by itself and hands the job back by id.
  const status = typeof job.status === "string" && JOB_STATUSES.has(job.status) ? (job.status as JobStatus) : "running";
  const error = isRecord(job.error) ? job.error : null;
  const usage = isRecord(job.usage) ? job.usage : null;
  const content = isRecord(job.content) ? job.content : null;
  const tokens = usage?.completion_tokens ?? usage?.total_tokens;
  return {
    status,
    errorCode: typeof error?.code === "string" ? error.code : null,
    errorMessage: typeof error?.message === "string" ? error.message : typeof job.error === "string" ? job.error : null,
    tokens: typeof tokens === "number" && Number.isFinite(tokens) ? tokens : null,
    videoUrl: typeof content?.video_url === "string" ? content.video_url : null,
    resolution: typeof job.resolution === "string" ? job.resolution : null,
    // `adaptive` is the request, not a shape.
    ratio: typeof job.ratio === "string" && (VIDEO_ASPECT_RATIOS as readonly string[]).includes(job.ratio) ? job.ratio : null,
    duration: typeof job.duration === "number" && job.duration > 0 ? job.duration : null,
  };
}

function isTerminal(status: JobStatus): boolean {
  return status === "succeeded" || status === "failed" || status === "cancelled" || status === "expired";
}

/**
 * Fetch the finished mp4 from the signed link the job carries. The link needs
 * no key and gets none: it points at BytePlus's storage, not at the API.
 */
async function downloadVideo(jobId: string, videoUrl: string | null): Promise<Buffer> {
  if (!videoUrl) throw new Error(`The video job "${jobId}" finished without a download link.`);
  let url: URL;
  try {
    url = new URL(videoUrl);
  } catch {
    throw new Error(`The video job "${jobId}" finished with a download link that is not a URL.`);
  }
  if (url.protocol !== "https:" || url.username || url.password || !isPublicHostname(url.hostname)) {
    throw new Error(`The video job "${jobId}" finished with a download link this agent computer will not fetch (${url.protocol}//${url.hostname}).`);
  }
  let response: Response;
  try {
    response = await fetch(url, { method: "GET", signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  } catch (error) {
    throw new Error(`The finished video could not be downloaded: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!response.ok) {
    if (response.status === 403 || response.status === 404 || response.status === 410) {
      throw new Error(
        `The download link for job "${jobId}" was refused (HTTP ${response.status}). A link lasts 24 hours and a limited number of downloads — collect the job again with jobId for a fresh one, and generate the video again only if that fails too.`,
      );
    }
    throw new Error(`Downloading the finished video failed (HTTP ${response.status}).`);
  }
  if (Number(response.headers.get("content-length")) > MAX_DOWNLOAD_BYTES) {
    throw new Error(`The file behind job "${jobId}" is too large to be a video clip.`);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.byteLength === 0) throw new Error(`The video service returned an empty file for job "${jobId}".`);
  return bytes;
}

/** A name on the public internet: not an IP address, not this machine or its network. */
function isPublicHostname(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (!host.includes(".") || host.includes(":") || /^[\d.]+$/.test(host)) return false;
  return !/(^|\.)(localhost|local|internal|lan|home\.arpa)$/.test(host);
}

/** The key goes to the ModelArk host and nowhere a redirect points. */
async function bytePlusFetch(url: string, apiKey: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, {
      ...init,
      headers: { ...(init.headers as Record<string, string> | undefined), Authorization: `Bearer ${apiKey}` },
      redirect: "error",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new TransientServiceError(`The video service could not be reached: ${message}`);
  }
}

/** A failure worth another poll: the network, a 5xx, or a 429. */
class TransientServiceError extends Error {}

/**
 * Past submit the job may be billed, so every failure names its id — a retry
 * then collects the render instead of paying for a second one. Messages that
 * already name the job (an expired id, a stopped wait) pass through as-is.
 */
function withJobId(error: unknown, jobId: string): Error {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes(`"${jobId}"`)) return error instanceof Error ? error : new Error(message);
  return new Error(
    `${message} The render itself may be fine: retry with jobId "${jobId}" to collect it — starting a new video would bill again.`,
  );
}

const ACTIVATE_HINT =
  "Ask the agent computer's owner or an admin to activate Dreamina Seedance 2.5 in the BytePlus ModelArk console (Model activation, region ap-southeast-1) — BytePlus asks for a balance above USD 30, an AI Savings Plan, or a Seedance resource pack before it activates the model.";
const CONTENT_HINT =
  "Rephrase, or use different inputs — the service refuses pictures and clips that show a real person's face, protected characters and logos, and anything violent or explicit. A refused request is not billed.";

/** BytePlus's codes for "this account may not use the model yet". */
const NOT_ACTIVATED_CODES = new Set(["ModelNotOpen", "OperationDenied.ServiceNotOpen", "InvalidEndpointOrModel.NotFound"]);
const OVERDUE_CODES = new Set(["AccountOverdueError", "OperationDenied.ServiceOverdue", "InvalidAccountStatus"]);
/** A 429 that waiting a minute will not clear. */
const QUOTA_CODES = new Set(["QuotaExceeded", "SetLimitExceeded"]);

function isContentRefusal(code: string, message: string): boolean {
  return /SensitiveContentDetected/i.test(code) || /sensitive|policy|moderat|safety|prohibit/i.test(message);
}

/** Turn an HTTP status + body into the sentence an agent can act on. */
export function describeBytePlusFailure(status: number, detail: string): string {
  const { code, message } = parseApiError(detail);
  const said = [code, message].filter(Boolean).join(": ");
  if (/SensitiveContentDetected/i.test(code) || (status === 400 && isContentRefusal(code, message))) {
    return `The video service declined this request on content grounds (HTTP ${status}). ${CONTENT_HINT} ${said}`.trim();
  }
  if (NOT_ACTIVATED_CODES.has(code) || status === 404) {
    return `Seedance 2.5 is not available to this BytePlus account yet (HTTP ${status}). ${ACTIVATE_HINT} ${said}`.trim();
  }
  if (OVERDUE_CODES.has(code)) {
    return `The BytePlus account behind BYTEPLUS_API_KEY has an overdue balance or is suspended (HTTP ${status}) — ask the agent computer's owner or an admin to settle it in the BytePlus console, then retry. ${said}`.trim();
  }
  if (status === 401 || code === "AuthenticationError") {
    return `BytePlus rejected the BYTEPLUS_API_KEY key (HTTP ${status}) — ask the agent computer's owner or an admin to check it under Settings → Keychain. It must be a ModelArk API key made in region ap-southeast-1. ${said}`.trim();
  }
  if (status === 403) {
    return `BytePlus refused this key for video generation (HTTP 403) — ask the agent computer's owner or an admin to check what the key's project is allowed to use in the BytePlus ModelArk console. ${said}`.trim();
  }
  if (status === 429 && QUOTA_CODES.has(code)) {
    return `The BytePlus account has reached a quota or spending limit (HTTP 429) — ask the agent computer's owner or an admin to check the balance and the usage limits in the BytePlus ModelArk console. ${said}`.trim();
  }
  if (status === 429) {
    return `BytePlus is rate-limiting video generation (HTTP 429) — wait a minute and retry. ${said}`.trim();
  }
  if (status === 413) {
    return `The request was too large for the video service (HTTP 413) — use fewer or smaller references. ${said}`.trim();
  }
  if (status === 400) {
    return `The video service rejected the request (HTTP 400): ${said || "no detail"}. Nothing was generated or billed.`;
  }
  if (status >= 500) {
    return `The video service had an error (HTTP ${status}) — retry in a moment. ${said}`.trim();
  }
  return `Video generation failed (HTTP ${status}): ${said || "no detail"}`;
}

/** A job that was accepted but did not finish. */
export function describeJobFailure(status: JobStatus, code: string | null, message: string | null): string {
  const detail = [code?.trim(), message?.trim()].filter(Boolean).join(": ");
  if (status === "failed" && /TaskType(Constraint|Mismatch)/.test(code ?? "")) {
    return `The video service read this request as a different kind of video task than the one sent: ${detail}. With a clip in referenceVideos, say which it is. To change the clip itself (add, remove, replace, restyle), set videoTask to "edit" and leave duration and aspectRatio out. For a new shot that only borrows its motion or look, keep videoTask "reference" and word the prompt as a new shot. To continue a clip, pass it as firstFrame instead. A failed render is not billed.`;
  }
  if (status === "failed" && isContentRefusal(code ?? "", message ?? "")) {
    return `The video service refused to render this on content grounds: ${detail}. ${CONTENT_HINT}`;
  }
  if (status === "expired") {
    return `The video job ran past the service's time limit and expired${detail ? `: ${detail}` : ""}. Try again — a shorter or lower-resolution shot renders faster.`;
  }
  if (status === "cancelled") {
    return `The video job was cancelled${detail ? `: ${detail}` : ""}.`;
  }
  return `The video job failed${detail ? `: ${detail}` : " without a reason"}. A failed render is not billed. Adjust the prompt or inputs and try again.`;
}

/** The `code` and `message` of a BytePlus error body, or the raw text when it is not one. */
function parseApiError(detail: string): { code: string; message: string } {
  const trimmed = detail.trim();
  if (!trimmed) return { code: "", message: "" };
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    const error = isRecord(parsed) && isRecord(parsed.error) ? parsed.error : null;
    if (error) {
      return {
        code: typeof error.code === "string" ? error.code.slice(0, 120) : "",
        message: typeof error.message === "string" ? error.message.slice(0, 400) : "",
      };
    }
  } catch {
    // not JSON — fall through to the raw text
  }
  return { code: "", message: trimmed.slice(0, 400) };
}

// --- outputs ------------------------------------------------------------------

/**
 * Where the video goes. A requested path keeps its stem and takes `.mp4`
 * (the only format the service returns); the default lands under `videos/`
 * with a timestamp and a slug of the prompt's first words, like the image
 * tool's `images/`.
 */
export function outputPath(requested: string | undefined, prompt: string): string {
  if (requested && requested.trim()) {
    const rel = requested.trim().split("\\").join("/").replace(/\/+$/, "");
    return extname(rel).toLowerCase() === ".mp4" ? rel : `${rel.replace(/\.(mov|webm|m4v)$/i, "")}.mp4`;
  }
  const stamp = new Date()
    .toISOString()
    .replace(/\.\d+Z$/, "")
    .replace(/[-:]/g, "")
    .replace("T", "-");
  const words = prompt
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(/\s+/)
    .slice(0, 5)
    .join("-")
    .slice(0, 48);
  return `videos/${stamp}${words ? `-${words}` : ""}.mp4`;
}

function resolveOutput(agentRoot: string, requested: string | undefined, prompt: string): { rel: string; abs: string } {
  const rel = outputPath(requested, prompt);
  return { rel, abs: resolveContainedWorkspacePath(agentRoot, rel) };
}

function abortSignalOf(context: unknown): AbortSignal | undefined {
  if (!isRecord(context)) return undefined;
  return context.abortSignal instanceof AbortSignal ? context.abortSignal : undefined;
}

/** Wait between polls; a stopped turn leaves the job running and says how to collect it. */
function sleep(ms: number, signal: AbortSignal | undefined, jobId: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const stopped = () =>
      new Error(`Stopped waiting for the video. The job keeps rendering — call video_generate with jobId "${jobId}" to collect it.`);
    if (signal?.aborted) {
      reject(stopped());
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(stopped());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
