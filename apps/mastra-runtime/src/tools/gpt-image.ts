import { createTool } from "@mastra/core/tools";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
import { z } from "zod";

import { loadEnv } from "../config.js";
import { assertSharedKeyUsable, callingAgentSlug } from "../shared-key-policy.js";
import { callAgentOsApi } from "../tool-http.js";
import { isRecord, resolveContainedWorkspacePath } from "./common.js";

// Text → image (and reference image + text → edited image), written to the
// agent's workspace and shown in chat.
//
// Single-lane on purpose, like `text_to_speech`: the Images API
// (`POST /images/generations`, `POST /images/edits`) is its own endpoint that
// the ChatGPT-subscription lane's Responses route cannot serve, so this tool
// reads the OPENAI_API_KEY runtime secret and nothing else — and surfaces a
// missing key as an actionable error rather than a provider 401.
//
// Two models, one tool. OpenAI ships Images 2.6 as a pair: Flare is the fast
// one, for quick iteration; Sunburst is the one for detailed work, following
// editing instructions and preserving reference subjects most precisely. The
// default follows the call — Flare for a fresh generation, Sunburst as soon as
// a reference image is in play — and the agent can override either way.
//
// What 2.6 added, all checked live on 2026-11-09:
// - `complexity` (low | medium | high; the API defaults to high): how much the
//   model plans before drawing, apart from `quality`. No separate fee.
// - SVG output: a second, text model writes the SVG from a rendered reference
//   image, so the call needs `svg.model` (a JSON object on generations, the
//   `svg[model]` form field on edits — both verified, though the guide says
//   edits can't make SVG). One image per call. Billed as the reference image
//   plus the writer's tokens, reported separately as `svg_usage`.
// - GIF output: `frame_count` 2–16 (default 9), `frame_duration_ms` (the
//   guide documents 20–2000; the API accepted 3000). All frames render on one
//   sheet whose longest edge is at most 3840 within a pixel budget, so frames
//   must be small: 512x512 and 640x640 fit 16 frames; 768x768 and 1024x576
//   fit 9 but not 16; 1024x1024 fits none. No mask with GIF.
// - Markup-guided edits: a transparent PNG the size of the first reference
//   image, with marks drawn where the change goes, sent as `markup`. Can't be
//   combined with `mask` (HTTP 400).

export const GPT_IMAGE_GENERATE_TOOL_ID = "gpt_image_generate";

export const GPT_IMAGE_MODELS = ["gpt-image-2.6-flare", "gpt-image-2.6-sunburst"] as const;
export type GptImageModel = (typeof GPT_IMAGE_MODELS)[number];
export const GPT_IMAGE_DEFAULT_GENERATE_MODEL: GptImageModel = "gpt-image-2.6-flare";
export const GPT_IMAGE_DEFAULT_EDIT_MODEL: GptImageModel = "gpt-image-2.6-sunburst";

const QUALITIES = ["low", "medium", "high", "xhigh", "max", "auto"] as const;
const BACKGROUNDS = ["auto", "opaque", "transparent"] as const;
const OUTPUT_FORMATS = ["png", "jpeg", "webp", "svg", "gif"] as const;
type OutputFormat = (typeof OUTPUT_FORMATS)[number];
const COMPLEXITIES = ["low", "medium", "high"] as const;

/**
 * The text model that writes an SVG. The API has no default and names no
 * recommendation; gpt-5.6-terra drew a clean icon in ~30 s in the 2026-11-09
 * trial (gpt-5.6-sol and gpt-6-astra did too; gpt-5.4-mini's was poor), and it
 * is the model the OCR side call already defaults to.
 */
export const GPT_IMAGE_DEFAULT_SVG_MODEL = "gpt-5.6-terra";
/** GIF frame limits — `frame_count` per the API, `frame_duration_ms` per the guide. */
const GIF_MIN_FRAMES = 2;
const GIF_MAX_FRAMES = 16;
const GIF_MIN_FRAME_MS = 20;
const GIF_MAX_FRAME_MS = 2000;
/** The 1024x1024 default can't fit any GIF sheet; 512x512 fits all 16 frames. */
const GIF_DEFAULT_SIZE = "512x512";
/** The guide's limit for the markup annotation file. */
const MARKUP_LIMIT_BYTES = 50 * 1024 * 1024;

/** The API caps a prompt at 32,000 characters for the GPT image models. */
const MAX_PROMPT_CHARS = 32_000;
/** The edits endpoint takes up to 16 reference images. */
const MAX_REFERENCE_IMAGES = 16;
/** Per reference image, from the API's own limit. */
const REFERENCE_IMAGE_LIMIT_BYTES = 50 * 1024 * 1024;
/** A mask must be a PNG under 4 MB with the first reference image's dimensions. */
const MASK_LIMIT_BYTES = 4 * 1024 * 1024;
/** Images per call — the API allows 10; four is plenty for a chat and keeps one call bounded. */
const MAX_IMAGES_PER_CALL = 4;
/** A `max`-quality render at a large size can take minutes. */
const REQUEST_TIMEOUT_MS = 5 * 60 * 1000;

const MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
};
const EXT_BY_FORMAT: Record<OutputFormat, string> = {
  png: ".png",
  jpeg: ".jpg",
  webp: ".webp",
  svg: ".svg",
  gif: ".gif",
};
const MIME_BY_FORMAT: Record<OutputFormat, string> = {
  png: "image/png",
  jpeg: "image/jpeg",
  webp: "image/webp",
  svg: "image/svg+xml",
  gif: "image/gif",
};
/** Extensions a requested output path may already carry (swapped for the format's). */
const OUTPUT_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp", ".svg", ".gif"]);
/** What the edits endpoint accepts as a reference image. */
const ACCEPTED_REFERENCE_MIME = new Set(["image/png", "image/jpeg", "image/webp"]);

export type ChatAttachment = {
  drive_object_id: string;
  filename: string;
  mime_type: string;
  download_url: string;
};

const generatedImageSchema = z.object({
  // Workspace-relative path of the written image file.
  workspace_path: z.string(),
  // Stable control-plane serving path the chat renders inline — null when
  // the upload for chat display failed (the file is still on disk).
  imagePath: z.string().nullable(),
  bytes: z.number().int().nonnegative(),
});

export const gptImageGenerateTool = createTool({
  id: GPT_IMAGE_GENERATE_TOOL_ID,
  description:
    "Generate an image from a text prompt with OpenAI's Images 2.6 models, or edit/restyle/combine reference images by describing the change. Every result is saved into the agent's own workspace and shown in chat automatically — never paste paths or links into your reply for that. Without `referenceImages` it is a fresh generation (default model gpt-image-2.6-flare, the fast one); with them it is an edit (default gpt-image-2.6-sunburst, the precise one that preserves the reference subjects and follows editing instructions) — pass `model` to override either way. A reference image is a workspace path (a file you downloaded or made earlier, or a previous result's `workspace_path`) or a chat attachment named by its `drive_object_id` or exact filename from the Agent computer context attachment manifest; up to 16, each PNG/JPEG/WebP under 50 MB. To show WHERE an edit goes, use either `maskPath` (a PNG with transparent pixels where the first reference image may change; nothing else changes) or `markupPath` (a transparent PNG the size of the first reference image with circles, arrows, scribbles or short notes drawn on it; the model follows the marks and leaves them out of the result) — not both. When a face, logo, or product must stay exactly as it is, say so in the prompt — there is no fidelity parameter. `size` is `1024x1024`, `1536x1024` (landscape), `1024x1536` (portrait), `auto`, or any `WIDTHxHEIGHT` with both sides divisible by 16 and an aspect ratio within 3:1 (up to 3840x2160). `quality` runs low → medium → high → xhigh → max (default high; cost and time rise with it — draft at medium, finish at xhigh or max). `complexity` (low | medium | high, default high) is how much the model plans before drawing, separate from quality and with no extra fee: keep high for dense text, complex layouts and many related objects; low is faster for simple pictures. `outputFormat` png (default) | jpeg | webp | svg | gif. `svg` makes a scalable vector file — logos, icons, flat illustrations — one per call: a second model (`svgModel`, default gpt-5.6-terra) writes the SVG from a rendered reference whose look `quality` sets; expect ~30 s. `gif` makes a short looping animation: describe the motion and the loop in the prompt; `frameCount` 2–16 (default 9), `frameDurationMs` 20–2000 per frame (default 200). All GIF frames are drawn on one sheet, so keep them small — size defaults to 512x512 for a GIF (fits 16 frames); 768x768 and 1024x576 fit 9, 1024x1024 fits none; no mask with GIF. `background: transparent` works with png, webp, gif and svg, not jpeg. Requires the OPENAI_API_KEY runtime secret; billed per image by OpenAI.",
  inputSchema: z.object({
    prompt: z
      .string()
      .min(1)
      .max(MAX_PROMPT_CHARS)
      .describe(
        "What to make, or — with reference images — what to change. Be concrete: subject, composition, style, lighting, colours, any text to render verbatim (in quotes), what must NOT appear.",
      ),
    referenceImages: z
      .array(z.string().min(1))
      .max(MAX_REFERENCE_IMAGES)
      .optional()
      .describe(
        "Images to edit, restyle, or draw from (max 16). Each entry is a workspace-relative path, or a chat attachment's drive_object_id or exact filename. Omit for a fresh generation.",
      ),
    maskPath: z
      .string()
      .optional()
      .describe(
        "Workspace-relative path to a PNG mask: fully transparent pixels mark where the FIRST reference image may change; everything else is kept. Same dimensions as that image, under 4 MB. Not with markupPath or a GIF.",
      ),
    markupPath: z
      .string()
      .optional()
      .describe(
        "A transparent PNG with marks — circles, arrows, scribbles, short written notes — drawn over the FIRST reference image to show where and what to change; the prompt says what the marks mean. Exactly that image's dimensions, under 50 MB. A workspace path (e.g. one you drew with a short Python/Pillow script on a transparent canvas) or a chat attachment's drive_object_id or filename. Needs referenceImages; not with maskPath.",
      ),
    model: z
      .enum(GPT_IMAGE_MODELS)
      .optional()
      .describe(
        "gpt-image-2.6-flare (fast, high-quality everyday generation) or gpt-image-2.6-sunburst (editing precision, best subject preservation). Defaults to flare for generation and sunburst when reference images are given.",
      ),
    size: z
      .string()
      .optional()
      .describe(
        "'1024x1024' (default; '512x512' for a GIF), '1536x1024', '1024x1536', 'auto', or a custom 'WIDTHxHEIGHT' (both divisible by 16, aspect within 1:3–3:1, max 3840x2160). For a GIF it is the size of each frame.",
      ),
    quality: z
      .enum(QUALITIES)
      .optional()
      .describe("low | medium | high (default) | xhigh | max | auto. Higher is slower and costs more."),
    complexity: z
      .enum(COMPLEXITIES)
      .optional()
      .describe(
        "low | medium | high (the default). How much the model plans before drawing — high for dense text, complex layouts and many related objects; low is faster for simple pictures. No extra fee.",
      ),
    background: z
      .enum(BACKGROUNDS)
      .optional()
      .describe("'auto' (default), 'opaque', or 'transparent' (png, webp, gif or svg; not jpeg) — e.g. for logos, stickers, cut-outs."),
    outputFormat: z
      .enum(OUTPUT_FORMATS)
      .optional()
      .describe(
        "File format of the result: png (default), jpeg, webp, svg (a scalable vector file; one per call), or gif (a short looping animation).",
      ),
    svgModel: z
      .string()
      .optional()
      .describe(
        "Only for outputFormat svg: the OpenAI text model that writes the SVG (default gpt-5.6-terra). gpt-6-astra may suit an intricate illustration but is slower and costs more.",
      ),
    frameCount: z
      .number()
      .int()
      .min(GIF_MIN_FRAMES)
      .max(GIF_MAX_FRAMES)
      .optional()
      .describe("Only for outputFormat gif: number of frames, 2–16 (default 9). More frames need smaller frames."),
    frameDurationMs: z
      .number()
      .int()
      .min(GIF_MIN_FRAME_MS)
      .max(GIF_MAX_FRAME_MS)
      .optional()
      .describe("Only for outputFormat gif: how long each frame shows, 20–2000 ms (default 200)."),
    n: z
      .number()
      .int()
      .min(1)
      .max(MAX_IMAGES_PER_CALL)
      .optional()
      .describe("How many variations to make in one call (1–4, default 1; always 1 for svg). Each is billed separately."),
    workspacePath: z
      .string()
      .optional()
      .describe(
        "Workspace-relative output path for the image, e.g. 'images/hero-banner.png' (extension optional — it follows outputFormat). With n > 1 the files are numbered '-1', '-2', … Defaults to 'images/<timestamp>-<prompt words>'. Parent folders are created.",
      ),
  }),
  outputSchema: z.object({
    // One entry per generated image, in the API's order.
    images: z.array(generatedImageSchema),
    // Convenience duplicate of images[0].imagePath so a single result reads
    // like a screenshot card.
    imagePath: z.string().nullable(),
    model: z.enum(GPT_IMAGE_MODELS),
    mode: z.enum(["generate", "edit"]),
    size: z.string(),
    quality: z.enum(QUALITIES),
    output_format: z.enum(OUTPUT_FORMATS),
    // Token usage the API reports for the call, when it does.
    usage: z
      .object({
        input_tokens: z.number().int().nonnegative().nullable(),
        output_tokens: z.number().int().nonnegative().nullable(),
        total_tokens: z.number().int().nonnegative().nullable(),
      })
      .nullable(),
    // SVG only: the writer model's tokens, billed at that model's rate on top
    // of the reference image in `usage`.
    svg_usage: z
      .object({
        model: z.string().nullable(),
        input_tokens: z.number().int().nonnegative().nullable(),
        output_tokens: z.number().int().nonnegative().nullable(),
        total_tokens: z.number().int().nonnegative().nullable(),
      })
      .nullable(),
  }),
  execute: async (input, context) => {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      throw new Error(
        "gpt_image_generate needs the OPENAI_API_KEY runtime secret, which is not set for this agent computer. Image generation is billed per image by OpenAI and cannot run on a ChatGPT subscription. Ask an operator to add the key under Settings → Keychain, then retry.",
      );
    }

    assertSharedKeyUsable("openai", callingAgentSlug(context));

    const agentRoot = resolveAgentRoot(context);
    const attachments = parseChatAttachments(context?.requestContext?.get?.("attachments"));

    const outputFormat: OutputFormat = input.outputFormat ?? "png";
    const references = await loadReferenceImages(input.referenceImages ?? [], attachments, agentRoot);
    const mode: "generate" | "edit" = references.length > 0 ? "edit" : "generate";
    if (input.maskPath && mode === "generate") {
      throw new Error("maskPath only applies to an edit — pass the image to edit in referenceImages as well.");
    }
    if (input.markupPath && mode === "generate") {
      throw new Error("markupPath only applies to an edit — pass the image the marks are drawn over in referenceImages as well.");
    }
    if (input.maskPath && input.markupPath) {
      throw new Error("Use maskPath or markupPath, not both — the API rejects the two together. A mask limits the change to a region; markup points at it.");
    }
    if (input.maskPath && outputFormat === "gif") {
      throw new Error("A GIF can't use maskPath. Describe the region in the prompt, or draw it with markupPath.");
    }
    const mask = input.maskPath ? await loadMask(input.maskPath, agentRoot) : null;
    const markup = input.markupPath ? await loadMarkup(input.markupPath, attachments, agentRoot) : null;

    const model = input.model ?? (mode === "edit" ? GPT_IMAGE_DEFAULT_EDIT_MODEL : GPT_IMAGE_DEFAULT_GENERATE_MODEL);
    const size = normalizeSize(input.size, outputFormat === "gif" ? GIF_DEFAULT_SIZE : undefined);
    const quality = input.quality ?? "high";
    const background = input.background ?? "auto";
    if (background === "transparent" && outputFormat === "jpeg") {
      throw new Error("A transparent background needs outputFormat png, webp, gif or svg — JPEG cannot carry transparency.");
    }
    const n = input.n ?? 1;
    if (outputFormat === "svg" && n > 1) {
      throw new Error("SVG output makes one image per call — use n=1, and call again for another variation.");
    }
    // The format-specific knobs only travel with their format: the model emits
    // every optional key it knows about, and the API rejects `frame_count` on
    // anything but a GIF.
    const extras: FormatExtras = {
      complexity: input.complexity,
      svgModel: outputFormat === "svg" ? input.svgModel?.trim() || GPT_IMAGE_DEFAULT_SVG_MODEL : undefined,
      frameCount: outputFormat === "gif" ? input.frameCount : undefined,
      frameDurationMs: outputFormat === "gif" ? input.frameDurationMs : undefined,
    };

    const response = mode === "edit"
      ? await requestEdit(apiKey, {
          model,
          prompt: input.prompt,
          images: references,
          mask,
          markup,
          size,
          quality,
          background,
          outputFormat,
          n,
          ...extras,
        })
      : await requestGeneration(apiKey, {
          model,
          prompt: input.prompt,
          size,
          quality,
          background,
          outputFormat,
          n,
          ...extras,
        });

    const files = decodeImages(response);
    if (files.length === 0) {
      throw new Error("Image generation returned no image data.");
    }

    const relPaths = outputPaths(input.workspacePath, input.prompt, outputFormat, files.length);
    const images: z.infer<typeof generatedImageSchema>[] = [];
    for (let i = 0; i < files.length; i += 1) {
      const rel = relPaths[i]!;
      const abs = resolveContainedWorkspacePath(agentRoot, rel);
      await mkdir(dirname(abs), { recursive: true });
      await writeFile(abs, files[i]!);
      const imagePath = await uploadImageForChat(files[i]!, outputFormat);
      images.push({ workspace_path: rel, imagePath, bytes: files[i]!.length });
    }

    return {
      images,
      imagePath: images[0]?.imagePath ?? null,
      model,
      mode,
      size,
      quality,
      output_format: outputFormat,
      usage: readUsage(response),
      svg_usage: readSvgUsage(response),
    };
  },
});

// --- OpenAI calls -------------------------------------------------------------

/** The 2.6 knobs. Each is sent only when set; the API then uses its default. */
type FormatExtras = {
  complexity?: (typeof COMPLEXITIES)[number];
  /** Set exactly when the output is SVG — the API requires it there. */
  svgModel?: string;
  frameCount?: number;
  frameDurationMs?: number;
};

type GenerationRequest = FormatExtras & {
  model: GptImageModel;
  prompt: string;
  size: string;
  quality: (typeof QUALITIES)[number];
  background: (typeof BACKGROUNDS)[number];
  outputFormat: OutputFormat;
  n: number;
};

type EditRequest = GenerationRequest & {
  images: ReferenceImage[];
  mask: LoadedFile | null;
  markup: LoadedFile | null;
};

type ReferenceImage = LoadedFile & { label: string };
export type LoadedFile = { bytes: Buffer; mimeType: string; filename: string };

async function requestGeneration(apiKey: string, req: GenerationRequest): Promise<unknown> {
  const body: Record<string, unknown> = {
    model: req.model,
    prompt: req.prompt,
    n: req.n,
    size: req.size,
    quality: req.quality,
    output_format: req.outputFormat,
  };
  if (req.background !== "auto") body.background = req.background;
  if (req.complexity) body.complexity = req.complexity;
  if (req.svgModel) body.svg = { model: req.svgModel };
  if (req.frameCount !== undefined) body.frame_count = req.frameCount;
  if (req.frameDurationMs !== undefined) body.frame_duration_ms = req.frameDurationMs;
  const response = await openaiFetch("https://api.openai.com/v1/images/generations", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  return response;
}

async function requestEdit(apiKey: string, req: EditRequest): Promise<unknown> {
  const form = new FormData();
  form.set("model", req.model);
  form.set("prompt", req.prompt);
  form.set("n", String(req.n));
  form.set("size", req.size);
  form.set("quality", req.quality);
  form.set("output_format", req.outputFormat);
  if (req.background !== "auto") form.set("background", req.background);
  if (req.complexity) form.set("complexity", req.complexity);
  // The multipart spelling of `svg: { model }` (verified live 2026-11-09).
  if (req.svgModel) form.set("svg[model]", req.svgModel);
  if (req.frameCount !== undefined) form.set("frame_count", String(req.frameCount));
  if (req.frameDurationMs !== undefined) form.set("frame_duration_ms", String(req.frameDurationMs));
  // No `input_fidelity`, ever. The 2.5 and 2.6 models all reject it with HTTP
  // 400 ("The model 'gpt-image-2.6-sunburst' does not support the
  // 'input_fidelity' parameter" — verified live 2026-09-09 on 2.5, again
  // 2026-11-09 on 2.6), despite the SDK docs saying it works on "gpt-image-1.5
  // and later". Subject fidelity is asked for in the prompt instead. Kept out
  // of the input schema too: the model emits every optional key it knows
  // about, so the only safe parameter is an absent one.
  for (const image of req.images) {
    form.append(
      "image[]",
      new Blob([new Uint8Array(image.bytes)], { type: image.mimeType }),
      image.filename,
    );
  }
  if (req.mask) {
    form.set("mask", new Blob([new Uint8Array(req.mask.bytes)], { type: "image/png" }), req.mask.filename);
  }
  // The marks go over the FIRST `image[]`; any further images stay plain
  // references (verified live with two images, 2026-11-09).
  if (req.markup) {
    form.set("markup", new Blob([new Uint8Array(req.markup.bytes)], { type: "image/png" }), req.markup.filename);
  }
  return await openaiFetch("https://api.openai.com/v1/images/edits", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
  });
}

async function openaiFetch(url: string, init: RequestInit): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Image generation request failed before a response arrived: ${message}`);
  }
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(describeApiFailure(response.status, detail));
  }
  return await response.json().catch(() => null);
}

/** Turn the API's status + body into the sentence an agent can act on. */
export function describeApiFailure(status: number, detail: string): string {
  const message = extractApiMessage(detail);
  if (status === 401 || status === 403) {
    return `OpenAI rejected the OPENAI_API_KEY runtime secret (HTTP ${status}) — ask an operator to check the key under Settings → Keychain. ${message}`.trim();
  }
  if (status === 429) {
    return `OpenAI image generation is rate-limited or out of quota (HTTP 429) — wait and retry, or ask an operator to check the OpenAI account's billing. ${message}`.trim();
  }
  if (status === 400 && /no supported sheet fits/i.test(message)) {
    return `The GIF's frames don't fit on one sheet (HTTP 400) — use smaller frames or fewer of them: 512x512 fits 16 frames, 768x768 and 1024x576 fit 9, 1024x1024 fits none. ${message}`.trim();
  }
  if (status === 400 && /safety|moderation|content policy|rejected/i.test(message)) {
    return `OpenAI declined this prompt on content grounds (HTTP 400). Rephrase — avoid real people's likenesses, protected characters, and anything violent or explicit. ${message}`.trim();
  }
  return `Image generation failed (HTTP ${status}): ${message || "no detail"}`;
}

function extractApiMessage(detail: string): string {
  const trimmed = detail.trim();
  if (!trimmed) return "";
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (isRecord(parsed) && isRecord(parsed.error) && typeof parsed.error.message === "string") {
      return parsed.error.message.slice(0, 400);
    }
  } catch {
    // not JSON — fall through to the raw text
  }
  return trimmed.slice(0, 400);
}

function decodeImages(response: unknown): Buffer[] {
  if (!isRecord(response) || !Array.isArray(response.data)) return [];
  const out: Buffer[] = [];
  for (const item of response.data) {
    if (!isRecord(item) || typeof item.b64_json !== "string" || !item.b64_json) continue;
    out.push(Buffer.from(item.b64_json, "base64"));
  }
  return out;
}

function readUsage(response: unknown) {
  if (!isRecord(response) || !isRecord(response.usage)) return null;
  const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);
  return {
    input_tokens: num(response.usage.input_tokens),
    output_tokens: num(response.usage.output_tokens),
    total_tokens: num(response.usage.total_tokens),
  };
}

function readSvgUsage(response: unknown) {
  if (!isRecord(response) || !isRecord(response.svg_usage)) return null;
  const usage = response.svg_usage;
  const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);
  return {
    model: typeof usage.model === "string" ? usage.model : null,
    input_tokens: num(usage.input_tokens),
    output_tokens: num(usage.output_tokens),
    total_tokens: num(usage.total_tokens),
  };
}

// --- inputs -------------------------------------------------------------------

/**
 * Validate a requested size against the API's rules for the 2.6 models
 * (the same as 2.5's; 3840x2160 checked live on Flare 2026-11-09):
 * the three standard sizes, `auto`, or a custom WIDTHxHEIGHT with both sides
 * divisible by 16, an aspect ratio within 1:3–3:1, and nothing beyond
 * 3840x2160. Checked here so a typo fails with the rule, not a provider 400.
 * `fallback` replaces the 1024x1024 default when no size is asked for (a GIF
 * takes 512x512, the frame size whose sheet fits every frame count).
 */
export function normalizeSize(requested: string | undefined, fallback = "1024x1024"): string {
  const value = (requested ?? "").trim().toLowerCase();
  if (!value) return fallback;
  if (value === "auto") return "auto";
  const match = value.match(/^(\d{2,4})x(\d{2,4})$/);
  if (!match) {
    throw new Error(
      `Unsupported size "${requested}". Use 1024x1024, 1536x1024, 1024x1536, auto, or a custom WIDTHxHEIGHT.`,
    );
  }
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (width % 16 !== 0 || height % 16 !== 0) {
    throw new Error(`Size ${width}x${height}: both width and height must be divisible by 16.`);
  }
  const ratio = width / height;
  if (ratio > 3 || ratio < 1 / 3) {
    throw new Error(`Size ${width}x${height}: the aspect ratio must stay within 1:3 to 3:1.`);
  }
  if (width > 3840 || height > 3840 || width * height > 3840 * 2160) {
    throw new Error(`Size ${width}x${height} exceeds the 3840x2160 maximum.`);
  }
  return `${width}x${height}`;
}

async function loadReferenceImages(
  refs: string[],
  attachments: ChatAttachment[],
  agentRoot: string,
): Promise<ReferenceImage[]> {
  const out: ReferenceImage[] = [];
  for (const ref of refs) {
    const trimmed = ref.trim();
    if (!trimmed) continue;
    const attachment = attachments.find(
      (item) => item.drive_object_id === trimmed || item.filename.toLowerCase() === trimmed.toLowerCase(),
    );
    const file = attachment
      ? await loadAttachment(attachment)
      : await loadWorkspaceImage(trimmed, agentRoot);
    if (!ACCEPTED_REFERENCE_MIME.has(file.mimeType)) {
      throw new Error(
        `Reference image "${trimmed}" is ${file.mimeType}; only PNG, JPEG, and WebP are accepted. Convert it first (e.g. \`magick in.heic out.jpg\`).`,
      );
    }
    if (file.bytes.byteLength > REFERENCE_IMAGE_LIMIT_BYTES) {
      throw new Error(`Reference image "${trimmed}" is larger than the 50 MB limit.`);
    }
    out.push({ ...file, label: trimmed });
  }
  return out;
}

/**
 * The markup overlay: a workspace file the agent drew, or a chat attachment a
 * person drew. The API checks the dimensions against the first reference
 * image after orientation; checking them here would mean decoding both.
 */
async function loadMarkup(
  markupPath: string,
  attachments: ChatAttachment[],
  agentRoot: string,
): Promise<LoadedFile> {
  const trimmed = markupPath.trim();
  const attachment = attachments.find(
    (item) => item.drive_object_id === trimmed || item.filename.toLowerCase() === trimmed.toLowerCase(),
  );
  const file = attachment ? await loadAttachment(attachment) : await loadWorkspaceImage(trimmed, agentRoot);
  if (file.mimeType !== "image/png") {
    throw new Error(
      `The markup must be a transparent PNG with the marks drawn on it; "${trimmed}" is ${file.mimeType}. Draw the marks on a transparent canvas the size of the first reference image and save it as .png.`,
    );
  }
  if (file.bytes.byteLength > MARKUP_LIMIT_BYTES) {
    throw new Error(`The markup "${trimmed}" is larger than the 50 MB limit.`);
  }
  return file;
}

async function loadMask(maskPath: string, agentRoot: string): Promise<LoadedFile> {
  const file = await loadWorkspaceImage(maskPath.trim(), agentRoot);
  if (file.mimeType !== "image/png") {
    throw new Error(`The mask must be a PNG with transparent pixels where the edit may happen; "${maskPath}" is ${file.mimeType}.`);
  }
  if (file.bytes.byteLength > MASK_LIMIT_BYTES) {
    throw new Error(`The mask "${maskPath}" is larger than the 4 MB limit.`);
  }
  return file;
}

async function loadWorkspaceImage(relPath: string, agentRoot: string): Promise<LoadedFile> {
  const abs = resolveContainedWorkspacePath(agentRoot, relPath);
  const mimeType = MIME_BY_EXT[extname(relPath).toLowerCase()];
  if (!mimeType) {
    throw new Error(
      `Cannot tell the image type of "${relPath}" from its extension — use a .png, .jpg/.jpeg, or .webp file (convert with \`magick\` if needed).`,
    );
  }
  let bytes: Buffer;
  try {
    bytes = await readFile(abs);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      throw new Error(
        `No file at workspace path "${relPath}". The path is relative to the agent's workspace root — list the directory first, or name a chat attachment by its drive_object_id or filename.`,
      );
    }
    if (code === "EISDIR") {
      throw new Error(`"${relPath}" is a directory, not an image file.`);
    }
    throw new Error(`Unable to read "${relPath}": ${(error as Error).message}`);
  }
  return { bytes, mimeType, filename: relPath.split("/").pop() || "image" };
}

export async function loadAttachment(attachment: ChatAttachment): Promise<LoadedFile> {
  const response = await fetch(attachment.download_url);
  if (!response.ok) {
    throw new Error(`Unable to download the chat attachment "${attachment.filename}" (HTTP ${response.status}).`);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  return {
    bytes,
    mimeType: attachment.mime_type.trim().toLowerCase(),
    filename: attachment.filename,
  };
}

export function parseChatAttachments(raw: unknown): ChatAttachment[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    if (!isRecord(item)) return [];
    const { drive_object_id, filename, mime_type, download_url } = item;
    if (
      typeof drive_object_id !== "string" ||
      typeof filename !== "string" ||
      typeof mime_type !== "string" ||
      typeof download_url !== "string"
    ) {
      return [];
    }
    return [{ drive_object_id, filename, mime_type, download_url }];
  });
}

// --- outputs ------------------------------------------------------------------

/**
 * Where the files go. A requested path keeps its stem and takes the format's
 * extension; the default lands under `images/` with a timestamp and a slug of
 * the prompt's first words, so a folder of results still reads as a list of
 * what was asked for. With several images the stem is numbered.
 */
export function outputPaths(
  requested: string | undefined,
  prompt: string,
  format: OutputFormat,
  count: number,
): string[] {
  const ext = EXT_BY_FORMAT[format];
  let stem: string;
  if (requested && requested.trim()) {
    const rel = requested.trim().split("\\").join("/").replace(/\/+$/, "");
    const known = extname(rel).toLowerCase();
    stem = OUTPUT_EXTENSIONS.has(known) ? rel.slice(0, -known.length) : rel;
  } else {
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
    stem = `images/${stamp}${words ? `-${words}` : ""}`;
  }
  if (count <= 1) return [`${stem}${ext}`];
  return Array.from({ length: count }, (_, i) => `${stem}-${i + 1}${ext}`);
}

/**
 * Offload one result to R2 through the control plane and return the stable
 * serving path the chat renders inline — the same lane browser screenshots
 * use. Null on any failure: the file is already on disk, and the tool result
 * says where, so a display miss never costs the image.
 */
async function uploadImageForChat(bytes: Buffer, format: OutputFormat): Promise<string | null> {
  const env = loadEnv();
  if (!env.agentOsApiUrl) return null;
  const tag = GPT_IMAGE_GENERATE_TOOL_ID;
  try {
    const mint = await callAgentOsApi(
      `${env.agentOsApiUrl}/api/runtime/browser-screenshots`,
      env.gatewaySecret,
      { tenantId: env.tenantId, kind: format },
      { timeoutMs: 10_000 },
    );
    if (!mint.ok) {
      // A control plane predating jpeg/webp presigns answers 400 for those
      // kinds; PNG is accepted everywhere.
      console.warn(`[${tag}] presign mint failed (HTTP ${mint.status}) kind=${format}`);
      return null;
    }
    const body = (await mint.json().catch(() => null)) as
      | { uploadUrl?: unknown; imagePath?: unknown }
      | null;
    if (typeof body?.uploadUrl !== "string" || typeof body?.imagePath !== "string") return null;
    // The serving path carries the kind as its extension; a mismatch means
    // the control plane fell back to a PNG presign, whose signature a
    // jpeg/webp PUT would fail anyway.
    if (!body.imagePath.endsWith(`.${format}`)) {
      console.warn(`[${tag}] control plane minted ${body.imagePath} for a ${format} upload`);
      return null;
    }
    const put = await fetch(body.uploadUrl, {
      method: "PUT",
      headers: { "Content-Type": MIME_BY_FORMAT[format] },
      body: new Uint8Array(bytes),
      signal: AbortSignal.timeout(120_000),
    });
    if (!put.ok) {
      console.warn(`[${tag}] R2 upload failed (HTTP ${put.status})`);
      return null;
    }
    return body.imagePath;
  } catch (err) {
    console.warn(`[${tag}] upload errored`, err);
    return null;
  }
}

/**
 * The calling agent's workspace root (`<root>/agents/<slug>`) — same base the
 * filesystem tools use. No agent identity → no output location, so throw.
 */
function resolveAgentRoot(context: { agent?: { agentId?: string } } | undefined): string {
  const agentSlug =
    typeof context?.agent?.agentId === "string" && context.agent.agentId.length > 0
      ? context.agent.agentId
      : null;
  if (!agentSlug) {
    throw new Error(
      "gpt_image_generate could not resolve the calling agent's workspace — the runtime did not provide an agent id.",
    );
  }
  return join(loadEnv().root, "agents", agentSlug);
}
