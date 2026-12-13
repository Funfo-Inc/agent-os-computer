/**
 * When a model's safety filter declines a message.
 *
 * A provider's classifier can refuse a request outright. Anthropic answers HTTP
 * 200 with `stop_reason: "refusal"`, which reaches us as a `content-filter`
 * finish with no text and no error, so nothing downstream sees a failure: a
 * channel posts nothing, and the person hears silence. The message also stays
 * in the thread's history, so every later request carries it and is refused
 * again. Seen on Sonnet 5.5 on 2026-11-05: after a flagged message, "Sorry,
 * ignore that. What does Agent OS do?" got no reply either.
 *
 * Two halves:
 *
 *   - `withRefusalReply` turns that finish into a plain reply, at the model so
 *     every surface gets it: chat channels, the web chat, background runs and
 *     agent tests. It is stored like any other reply. An error-shaped refusal
 *     (OpenAI's `cyber_policy`) doesn't come through here; the channels rewrite
 *     that one on its way out (channel-error-copy.ts).
 *   - `RefusedTurnFilter` leaves the refused exchange out of later prompts, so
 *     the next message starts clean. Prompt only: the stored transcript keeps
 *     both messages, as `CompactedHistoryFilter` does (compact-context.ts).
 *
 * The stored reply is the marker: the filter recognizes it by its text, so this
 * needs no new state and survives a restart.
 */
import type { ProcessInputArgs, ProcessInputResult, Processor } from "@mastra/core/processors";

import { MODEL_REFUSED_NOTICE } from "./channel-error-copy.js";
import { LOCALE_HEADER, type LaneLanguageModel } from "./lane-fallback-model.js";
import { normalizePromptLocale, promptLocale } from "./prompt-locale.js";

type StreamPart = { type: string; [field: string]: unknown };
type CallOptions = { prompt?: unknown; headers?: Record<string, string | undefined> };
type AnyModel = {
  specificationVersion: string;
  provider: string;
  modelId: string;
  supportedUrls: unknown;
  doGenerate(options: CallOptions): PromiseLike<unknown>;
  doStream(options: CallOptions): PromiseLike<unknown>;
};

const NOTICE_PART_ID = "provider-refusal-notice";

/** V3 reports `{ unified, raw }`, V2 the bare string. */
function isContentFilter(reason: unknown): boolean {
  if (reason === "content-filter") return true;
  return typeof reason === "object" && reason !== null && (reason as { unified?: unknown }).unified === "content-filter";
}

function stopped(reason: unknown): unknown {
  return typeof reason === "object" && reason !== null ? { ...reason, unified: "stop" } : "stop";
}

/** The provider's reason for the log, when it gives one. Never the person's words. */
function refusalCategory(part: StreamPart): string {
  const metadata = part.providerMetadata as { anthropic?: { stopDetails?: { category?: unknown } } } | undefined;
  const category = metadata?.anthropic?.stopDetails?.category;
  return typeof category === "string" ? category : "unknown";
}

/** The reply in the reader's language: known on some runs, else read from the prompt. */
function refusalNotice(options: CallOptions): string {
  const locale = normalizePromptLocale(options.headers?.[LOCALE_HEADER]) ?? promptLocale(options.prompt);
  return MODEL_REFUSED_NOTICE[locale];
}

/**
 * Wrap `model` (the catalog id `id`, for logs) so a `content-filter` finish ends
 * with a plain reply and an ordinary `stop`. A step that also called a tool is
 * left alone: its calls still have to run. Spec-agnostic like the other model
 * wrappers. `doGenerate` passes straight through, since agent turns stream.
 */
export function withRefusalReply(id: string, model: LaneLanguageModel): LaneLanguageModel {
  const inner = model as unknown as AnyModel;

  async function replying(options: CallOptions): Promise<unknown> {
    const result = await inner.doStream(options);
    const stream = (result as { stream?: unknown } | null)?.stream;
    if (!(stream instanceof ReadableStream)) return result;
    let calledTool = false;
    const replied = (stream as ReadableStream<StreamPart>).pipeThrough(
      new TransformStream<StreamPart, StreamPart>({
        transform(part, controller) {
          if (part.type === "tool-call") calledTool = true;
          if (part.type !== "finish" || calledTool || !isContentFilter(part.finishReason)) {
            controller.enqueue(part);
            return;
          }
          console.warn(`[provider-refusal] model=${id} category=${refusalCategory(part)}`);
          controller.enqueue({ type: "text-start", id: NOTICE_PART_ID });
          controller.enqueue({ type: "text-delta", id: NOTICE_PART_ID, delta: refusalNotice(options) });
          controller.enqueue({ type: "text-end", id: NOTICE_PART_ID });
          controller.enqueue({ ...part, finishReason: stopped(part.finishReason) });
        },
      }),
    );
    return { ...(result as object), stream: replied };
  }

  const wrapper: AnyModel = {
    specificationVersion: inner.specificationVersion,
    provider: inner.provider,
    modelId: inner.modelId,
    get supportedUrls() {
      return inner.supportedUrls;
    },
    doGenerate: (options) => inner.doGenerate(options),
    doStream: (options) => replying(options),
  };
  return wrapper as unknown as LaneLanguageModel;
}

const REFUSAL_REPLIES = Object.values(MODEL_REFUSED_NOTICE);

type HistoryMessage = { id: string; role: string; content?: unknown };

/** The last text in a stored message. */
function lastText(message: HistoryMessage): string {
  const content = message.content as { parts?: Array<{ type?: unknown; text?: unknown }>; content?: unknown } | undefined;
  const texts = (content?.parts ?? []).filter((part) => part.type === "text" && typeof part.text === "string");
  const last = texts[texts.length - 1]?.text;
  if (typeof last === "string") return last;
  return typeof content?.content === "string" ? content.content : "";
}

function isRefusalReply(message: HistoryMessage): boolean {
  const text = lastText(message).trim();
  return REFUSAL_REPLIES.some((reply) => text.endsWith(reply));
}

/**
 * Which messages in `history` make up refused exchanges: each refusal reply and
 * everything the person sent since the reply before it. A channel message is
 * stored with the role `signal`, so anything that isn't the agent's counts as
 * the person's. Pure; pinned by the tests.
 */
export function refusedTurnIds(history: HistoryMessage[]): string[] {
  const ids: string[] = [];
  let asked: string[] = [];
  for (const message of history) {
    if (message.role === "system") continue;
    if (message.role !== "assistant") {
      asked.push(message.id);
      continue;
    }
    if (isRefusalReply(message)) ids.push(...asked, message.id);
    asked = [];
  }
  return ids;
}

/**
 * Input processor dropping refused exchanges from the model's view of the
 * thread. Runs first, so the token budget applies to what is left. Never touches
 * the current turn's input (only `get.remembered`), never touches storage, and
 * fails open.
 */
export class RefusedTurnFilter implements Processor<"refused-turn-filter"> {
  readonly id = "refused-turn-filter" as const;
  readonly name = "RefusedTurnFilter";

  async processInput({ messageList }: ProcessInputArgs): Promise<ProcessInputResult> {
    try {
      const drop = refusedTurnIds(messageList.get.remembered.db() as HistoryMessage[]);
      if (drop.length > 0) messageList.removeByIds(drop);
    } catch {
      // A broken filter must never break the turn.
    }
    return messageList;
  }
}
