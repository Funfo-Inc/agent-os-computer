/**
 * `doGenerate` for a model whose backend only streams.
 *
 * The Codex subscription backend answers a non-streaming request with a bare
 * `Bad Request` (see tools/ocr-lane.ts). Every chat, task and channel turn
 * streams, so that never showed — but Mastra's `agent.generate()` calls the
 * model's `doGenerate`, and `generate()` is what the eval judge uses (evals.ts).
 * On a `codex/*` judge every grade failed before the model saw it. The agent
 * under test streams like any chat turn (eval-run.ts).
 *
 * `withGenerateViaStream` answers `doGenerate` by streaming the same call and
 * folding the parts into the finished result the AI SDK language-model spec
 * defines: text and reasoning joined per block in the order they started,
 * complete tool calls (and provider-executed results, files, sources) as they
 * arrived, the finish part's reason / usage / provider metadata, and the
 * stream's warnings and response metadata. `doStream` is untouched.
 *
 * Structural like the other model wrappers (stream-reconnect-model.ts): it
 * only reads a part's `type` and the fields the spec gives that type.
 */

import { toModelStreamError } from "./model-stream-error.js";

type Part = { type: string; [field: string]: unknown };
type StreamCallResult = {
  stream: ReadableStream<Part>;
  request?: unknown;
  response?: { headers?: unknown; [field: string]: unknown };
};
type StreamingModel = {
  specificationVersion: string;
  provider: string;
  modelId: string;
  supportedUrls: unknown;
  doGenerate(options: unknown): PromiseLike<unknown>;
  doStream(options: unknown): PromiseLike<unknown>;
};

/** Parts copied into `content` whole, minus nothing: the spec shapes match. */
const WHOLE_PARTS = new Set(["tool-call", "tool-result", "file", "source", "tool-approval-request"]);

const EMPTY_USAGE = {
  inputTokens: { total: undefined, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: undefined, text: undefined, reasoning: undefined },
};

/**
 * Read a streamed call to the end and return it as a generate result. Throws
 * the stream's first `error` part, as a non-streaming call would have thrown.
 * Pure apart from reading the stream; pinned by generate-via-stream.test.ts.
 */
export async function collectGenerateResult(result: StreamCallResult): Promise<Record<string, unknown>> {
  const content: Array<Record<string, unknown>> = [];
  const openBlocks = new Map<string, Record<string, unknown>>();
  let warnings: unknown[] = [];
  let responseMetadata: Record<string, unknown> = {};
  let finish: Part | null = null;

  const block = (kind: "text" | "reasoning", part: Part): Record<string, unknown> => {
    const key = `${kind}:${String(part.id ?? "")}`;
    let entry = openBlocks.get(key);
    if (!entry) {
      entry = { type: kind, text: "" };
      content.push(entry);
      openBlocks.set(key, entry);
    }
    if (part.providerMetadata) entry.providerMetadata = part.providerMetadata;
    return entry;
  };

  const reader = result.stream.getReader();
  try {
    for (;;) {
      const { value: part, done } = await reader.read();
      if (done) break;
      if (!part || typeof part.type !== "string") continue;
      switch (part.type) {
        case "stream-start":
          warnings = Array.isArray(part.warnings) ? part.warnings : [];
          break;
        case "response-metadata": {
          const { type: _type, ...meta } = part;
          responseMetadata = { ...responseMetadata, ...meta };
          break;
        }
        case "text-start":
        case "reasoning-start":
          block(part.type === "text-start" ? "text" : "reasoning", part);
          break;
        case "text-delta":
        case "reasoning-delta": {
          const entry = block(part.type === "text-delta" ? "text" : "reasoning", part);
          if (typeof part.delta === "string") entry.text = `${entry.text as string}${part.delta}`;
          break;
        }
        case "text-end":
        case "reasoning-end": {
          const kind = part.type === "text-end" ? "text" : "reasoning";
          block(kind, part);
          openBlocks.delete(`${kind}:${String(part.id ?? "")}`);
          break;
        }
        case "finish":
          finish = part;
          break;
        case "error":
          throw toModelStreamError(part.error);
        default:
          // tool-input-* only preview the arguments a tool-call part then
          // carries whole; `raw` is debugging output.
          if (WHOLE_PARTS.has(part.type)) content.push({ ...part });
      }
    }
  } finally {
    reader.releaseLock();
  }

  return {
    content,
    finishReason: finish?.finishReason ?? { unified: "other", raw: undefined },
    usage: finish?.usage ?? EMPTY_USAGE,
    ...(finish?.providerMetadata ? { providerMetadata: finish.providerMetadata } : {}),
    ...(result.request !== undefined ? { request: result.request } : {}),
    response: { ...responseMetadata, ...(result.response?.headers ? { headers: result.response.headers } : {}) },
    warnings,
  };
}

/** The model, with `doGenerate` answered by streaming. */
export function withGenerateViaStream<T extends StreamingModel>(model: T): T {
  const wrapper: StreamingModel = {
    specificationVersion: model.specificationVersion,
    provider: model.provider,
    modelId: model.modelId,
    get supportedUrls() {
      return model.supportedUrls;
    },
    doStream: (options) => model.doStream(options),
    doGenerate: async (options) => collectGenerateResult((await model.doStream(options)) as StreamCallResult),
  };
  return wrapper as T;
}
