import { openai } from "@ai-sdk/openai";
import { streamObject, streamText, type ModelMessage } from "ai";
import type { z } from "zod";

import { buildCodexModel, isCodexModel } from "../codex-model.js";
import { loadEnv, type RuntimeEnv } from "../config.js";
import { SharedKeyNotApprovedError, callingAgentSlug, sharedKeyUsable } from "../shared-key-policy.js";

/**
 * Which model reads the page, which credential pays, and how the call is shaped.
 *
 * The OCR MODEL FOLLOWS THE CALLING AGENT: an agent on `codex/gpt-5.6-sol`
 * transcribes with gpt-5.6-sol, an agent on `openai/gpt-5.5` with gpt-5.5, so
 * what the tool reads is what the agent itself would have seen. The lane only
 * speaks OpenAI (the runtime bundles no other vision provider), so an agent on
 * any other provider — or a call with no agent model on the request context —
 * reads with DEFAULT_OCR_MODEL. That default also trails an inherited model
 * as the last-resort lane, so a model id the metered API does not know still
 * ends in a transcript rather than an error.
 *
 * The LANE (credential) follows the caller too — an agent configured on
 * `codex/*` says "this workspace wants its ChatGPT subscription used", so its
 * tool calls bill there too, with the metered API key as the fallback. The
 * caller's model reaches us as `agent_model` on the per-turn requestContext
 * (set in agents.ts).
 *
 * The subscription backend is STREAMING-ONLY. Non-streaming generate calls
 * return a bare `Bad Request`. Every call uses streamText/streamObject on
 * both lanes, collecting the result. An earlier "vision broken" finding
 * measured the unsupported non-streaming path.
 *
 * The old "silently drops attachments" claim came from a transparent-pixel
 * fixture and attachment-presence questions. Content-based probes passed on
 * both lanes (2026-10-27). A short refusal/empty result still gets a bounded
 * fallback, but is not evidence of transport loss; a blank page is valid too.
 */
export const DEFAULT_OCR_MODEL = "gpt-5.6-terra" as const;

const CODEX_PREFIX = "codex/";
const OPENAI_PREFIX = "openai/";

/**
 * The OpenAI model id an OCR call runs on for `agentModel`, and whether it was
 * inherited from the agent rather than being the pinned default. Pure.
 */
export function ocrModelFor(
  agentModel: string | null | undefined,
): { modelId: string; inherited: boolean } {
  if (typeof agentModel === "string") {
    const trimmed = agentModel.trim();
    for (const prefix of [CODEX_PREFIX, OPENAI_PREFIX]) {
      if (trimmed.startsWith(prefix)) {
        const modelId = trimmed.slice(prefix.length);
        if (modelId.length > 0) return { modelId, inherited: true };
      }
    }
  }
  return { modelId: DEFAULT_OCR_MODEL, inherited: false };
}

export type OcrLaneId = "subscription" | "api-key";

/** One step of the fallback order: which credential, on which model id. */
export type OcrLanePlan = { id: OcrLaneId; modelId: string };

export type OcrLane = OcrLanePlan & {
  /** Model instance to call. */
  model: Parameters<typeof streamText>[0]["model"];
};

/**
 * Decide lane order — and the model on each lane — from the caller's model and
 * what credentials exist. Pure so the policy is testable without a network or
 * a runtime env.
 *
 * The subscription lane is only offered when the CALLING AGENT runs on it —
 * we never move a key-based agent's spend onto the subscription behind its
 * back. The API key trails as the fallback when present: first on the
 * inherited model, then on the default when the two differ, so a failed
 * read or an id the metered API rejects can still produce a transcript.
 */
export function laneOrderFor(input: {
  agentModel: string | null | undefined;
  hasApiKey: boolean;
  hasRuntimeEnv: boolean;
}): OcrLanePlan[] {
  const { modelId, inherited } = ocrModelFor(input.agentModel);
  const lanes: OcrLanePlan[] = [];
  if (isCodexModel(input.agentModel) && input.hasRuntimeEnv) {
    lanes.push({ id: "subscription", modelId });
  }
  if (input.hasApiKey) {
    lanes.push({ id: "api-key", modelId });
    if (inherited && modelId !== DEFAULT_OCR_MODEL) {
      lanes.push({ id: "api-key", modelId: DEFAULT_OCR_MODEL });
    }
  }
  return lanes;
}

type ToolContext = {
  requestContext?: { get?: (key: string) => unknown };
} | undefined;

function readAgentModel(context: ToolContext): string | null {
  const raw = context?.requestContext?.get?.("agent_model");
  return typeof raw === "string" && raw.length > 0 ? raw : null;
}

/**
 * Materialize the lanes for this call. Throws only when NOTHING can run, with
 * a message naming the fix rather than the internal reason.
 */
export function resolveOcrLanes(context: ToolContext, toolId: string): OcrLane[] {
  const agentModel = readAgentModel(context);
  let env: RuntimeEnv | null = null;
  if (isCodexModel(agentModel)) {
    try {
      env = loadEnv();
    } catch (error) {
      console.warn(`[${toolId}] loadEnv failed; subscription lane unavailable: ${(error as Error).message}`);
    }
  }
  const hasKey = Boolean(process.env.OPENAI_API_KEY?.trim());
  const mayUseKey = sharedKeyUsable("openai", callingAgentSlug(context));
  const order = laneOrderFor({
    agentModel,
    hasApiKey: hasKey && mayUseKey,
    hasRuntimeEnv: env !== null,
  });
  if (order.length === 0) {
    if (hasKey && !mayUseKey) throw new SharedKeyNotApprovedError("openai");
    throw new Error(
      `${toolId} has no usable model lane. Set the OPENAI_API_KEY runtime secret (Settings → Runtime secrets), or run the calling agent on a codex/* model with a connected ChatGPT subscription.`,
    );
  }
  return order.map((lane) => ({
    ...lane,
    model: lane.id === "subscription"
      ? buildCodexModel(env!, `${CODEX_PREFIX}${lane.modelId}`)
      : openai(lane.modelId),
  }));
}

/**
 * Does the response warrant a fallback? The OCR system prompts mandate the
 * exact token `[no text]` for an unreadable page, so on a file we know has
 * bytes, an empty or `[no text]` answer means either a genuinely blank page or
 * an unsuccessful read — indistinguishable from here, and both worth one retry
 * on the other lane. A refusal ("I can't see any image") lands here too.
 */
export function looksUnseen(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length === 0) return true;
  if (/^\[no text\]$/i.test(trimmed)) return true;
  // A refusal ("I don't see any image attached") is always SHORT. A real
  // transcript that happens to contain the words "no image" — a caption, a
  // form field — is not. Bounding the length is what keeps this from eating a
  // legitimate page; a genuinely near-empty page costs one cheap retry.
  if (trimmed.length > REFUSAL_MAX_CHARS) return false;
  const negated = /\b(no|not|none|cannot|unable|never)\b/i.test(trimmed) || /n['’]t\b/i.test(trimmed);
  const aboutTheFile =
    /\b(image|images|file|files|document|documents|attachment|attached|photo|picture|pdf|scan)\b/i.test(trimmed);
  return negated && aboutTheFile;
}

/** Longest reply still treated as a possible refusal rather than a transcript. */
const REFUSAL_MAX_CHARS = 120;

function filePartFor(bytes: Buffer, mimeType: string, filename: string | undefined) {
  return mimeType === "application/pdf"
    ? { type: "file" as const, data: bytes, mediaType: mimeType, filename: filename ?? "document.pdf" }
    : { type: "image" as const, image: bytes, mediaType: mimeType };
}

/**
 * One vision transcription/extraction call, walking the lanes in order.
 * Falls through to the next lane on a thrown error OR on a not-seen result;
 * the LAST lane's answer is returned as-is, because by then "[no text]" is the
 * honest answer rather than a lane problem.
 */
export async function runVisionText(input: {
  lanes: OcrLane[];
  system: string;
  prompt: string;
  bytes: Buffer;
  mimeType: string;
  filename?: string;
  toolId: string;
}): Promise<{ text: string; lane: OcrLaneId; modelId: string }> {
  const messages: ModelMessage[] = [
    {
      role: "user",
      content: [
        { type: "text", text: input.prompt },
        filePartFor(input.bytes, input.mimeType, input.filename),
      ],
    },
  ];

  let lastError: unknown = null;
  for (const [index, lane] of input.lanes.entries()) {
    const isLast = index === input.lanes.length - 1;
    try {
      // Errors raised mid-stream do not always reject the iterator — the SDK
      // can surface them on a background span, where a bare try/catch never
      // sees them (observed live: a bad model produced an unhandled rejection
      // and an empty transcript). `onError` captures them so a stream failure
      // becomes a lane failure instead of a silently empty result.
      let streamError: unknown = null;
      const result = streamText({
        model: lane.model,
        // `store: false` is valid on both lanes; the codex backend additionally
        // needs the body patches applied inside buildCodexModel.
        providerOptions: { openai: { store: false } },
        system: input.system,
        messages,
        onError: ({ error }) => {
          streamError = error;
        },
      });
      let text = "";
      for await (const delta of result.textStream) text += delta;
      if (streamError) throw streamError;
      if (!isLast && looksUnseen(text)) {
        console.warn(
          `[${input.toolId}] lane=${lane.id} model=${lane.modelId} returned no readable text for ${input.filename ?? "input"}; retrying on the next lane`,
        );
        continue;
      }
      return { text: text.trim(), lane: lane.id, modelId: lane.modelId };
    } catch (error) {
      lastError = error;
      if (isLast) break;
      console.warn(
        `[${input.toolId}] lane=${lane.id} model=${lane.modelId} failed (${(error as Error).message.slice(0, 120)}); falling back`,
      );
    }
  }
  throw new Error(
    `${input.toolId} failed on every model lane. Last error: ${describeLaneError(lastError)}`,
  );
}

/**
 * Structured extraction across the lanes. Unlike the text path there is no
 * reliable "did it see the file" sentinel — an empty row list is a legitimate
 * answer for a page with no transfers — so this falls back on thrown errors
 * only. Callers that need drop-detection should transcribe first and extract
 * from the text.
 */
export async function runVisionObject<T>(input: {
  lanes: OcrLane[];
  schema: z.ZodType<T>;
  system: string;
  prompt: string;
  bytes: Buffer;
  mimeType: string;
  filename?: string;
  toolId: string;
}): Promise<{ object: T; lane: OcrLaneId; modelId: string }> {
  const messages: ModelMessage[] = [
    {
      role: "user",
      content: [
        { type: "text", text: input.prompt },
        filePartFor(input.bytes, input.mimeType, input.filename),
      ],
    },
  ];

  let lastError: unknown = null;
  for (const [index, lane] of input.lanes.entries()) {
    const isLast = index === input.lanes.length - 1;
    try {
      let streamError: unknown = null;
      const stream = streamObject({
        model: lane.model,
        schema: input.schema,
        providerOptions: { openai: { store: false } },
        system: input.system,
        messages,
        onError: ({ error }) => {
          streamError = error;
        },
      });
      // `stream.object` only settles once the stream itself is consumed.
      for await (const partial of stream.partialObjectStream) void partial;
      if (streamError) throw streamError;
      return { object: await stream.object, lane: lane.id, modelId: lane.modelId };
    } catch (error) {
      lastError = error;
      if (isLast) break;
      console.warn(
        `[${input.toolId}] lane=${lane.id} model=${lane.modelId} extraction failed (${(error as Error).message.slice(0, 120)}); falling back`,
      );
    }
  }
  throw new Error(
    `${input.toolId} extraction failed on every model lane. Last error: ${describeLaneError(lastError)}`,
  );
}

function describeLaneError(error: unknown): string {
  if (!(error instanceof Error)) return "unknown error";
  const withStatus = error as Error & { statusCode?: unknown; status?: unknown };
  const status = typeof withStatus.statusCode === "number"
    ? withStatus.statusCode
    : typeof withStatus.status === "number"
      ? withStatus.status
      : undefined;
  if (status === 429) return `quota exhausted — ${error.message}`;
  if (status === 401 || status === 403) {
    return `authentication failed — check the OPENAI_API_KEY runtime secret or reconnect the ChatGPT subscription. ${error.message}`;
  }
  return error.message || "unknown error";
}
