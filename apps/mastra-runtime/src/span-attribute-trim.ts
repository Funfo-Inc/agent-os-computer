/**
 * Span-attribute trimming: stop writing the agent's whole system prompt onto
 * every span.
 *
 * **Measured on one busy computer (2026-08-15), 13 live spans / 342 KB:**
 *
 * ```
 *   attributes    222.1 KB  64.8%   of which instructions 211.4 KB (95.6%)
 *   input          88.6 KB  25.9%
 *   output         12.0 KB   3.5%
 * ```
 *
 * `attributes.instructions` is ~16 KB repeated on EVERY span — 62% of all span
 * bytes — and it is pure duplication: it's the agent's resolved system prompt,
 * which already lives in the agent config, and the span carries
 * `resolvedVersionId` pointing at the exact version it came from. Nothing is
 * recoverable from the span copy that isn't recoverable from the version.
 *
 * That duplication is why the observability store outgrows its query budget.
 * Compaction (observability-compact.ts) reclaims DuckDB's dead space, but it
 * cannot compress data that is genuinely there: after compacting, that
 * computer still held 2.18 GB for ~37k spans (~62 KB/span on disk). This is the other
 * half — bounding what goes in.
 *
 * **`input`/`output` are capped too, generously (since 2026-08-31).** The
 * original doctrine left them whole — "they are the evidence, truncation is
 * irreversible" — and that held while payloads stayed KB-scale. One
 * customer's computer broke it: an agent whose context carried a multi-MB tool-reference blob
 * produced LLM-step spans with ~550 KB inputs, every step, every run — ~1 GB
 * of spans in seven hours, which drove the store's autocheckpoint past the
 * DuckDB budget and fatally invalidated the instance mid-serving (see
 * observability-reopen.ts). Unbounded evidence eventually costs ALL the
 * evidence. The cap keeps head and tail (the system-prompt opening and the
 * latest turns are what a debugger reads), records the original size, and at
 * 64 KiB sits far above any span measured outside the incident — the read
 * paths were already capping list views harder than this
 * (`LIVE_LIST_INPUT_CAP`, `LIST_PAYLOAD_CAP`). Override with
 * `MASTRA_OBSERVABILITY_SPAN_PAYLOAD_CHARS` if a tenant needs bigger spans.
 */
import type { AnySpan, SpanOutputProcessor } from "@mastra/core/observability";

/**
 * Preview kept for `instructions`. Enough to recognise which prompt was in
 * effect at a glance; the full text is resolvable via `resolvedVersionId`.
 */
export const INSTRUCTIONS_PREVIEW_CHARS = 160;

/**
 * Ceiling for every other string attribute. Generous — the point is to bound
 * a pathological outlier, not to police normal metadata. `availableTools`, the
 * next largest attribute measured, is ~0.7 KB and passes untouched.
 */
export const MAX_ATTRIBUTE_CHARS = 2000;

/**
 * Ceiling for a span's serialized `input`/`output`. 64 KiB matches
 * `LIVE_LIST_INPUT_CAP` — what the live list was already willing to read back
 * per row — and is ~30x the largest whole-span size measured in normal
 * operation, so ordinary spans never touch it.
 */
export const MAX_PAYLOAD_CHARS = 65_536;

/**
 * Span types whose `input` echoes the step's whole prompt instead of carrying
 * anything of their own. In one computer's quarantined store (5 days to
 * 2026-10-19), span inputs broke down as:
 *
 * ```
 *   processor_run     3,769 MiB  (token-limiter, provider-history-compat, chat-channel-context, … ~6 per step)
 *   workspace_action    905 MiB  (workspace:mount:instructions)
 *   skill_action        902 MiB  (skill:inject)
 *   model_step          393 MiB  ← the step's own prompt, kept
 * ```
 *
 * That is 1.25 MiB per model step and ~1.4 GiB a day. At ~30 KB a row DuckDB
 * could no longer checkpoint the store inside its 4 GiB spill budget: the
 * 2026-10-19 outage (see observability-reopen.ts). The MODEL_STEP
 * span of the same step holds the prompt, so these copies are pure
 * duplication, the same case as `instructions` below.
 */
export const PROMPT_ECHO_SPAN_TYPES: ReadonlySet<string> = new Set([
  "processor_run",
  "skill_action",
  "workspace_action",
]);

/** Input kept on a prompt-echo span: enough, head and tail, to recognise the call. */
export const PROMPT_ECHO_INPUT_CHARS = 2000;

/**
 * Tool definitions carried on every MODEL_INFERENCE span: ~61 KB of JSON
 * schemas per provider call, 686 MiB in the same store. The MODEL_GENERATION
 * span keeps the full definitions once per run, so each inference keeps only
 * which tools it was offered.
 */
export function slimToolDefinitions(
  attributes: Record<string, unknown>,
): Record<string, unknown> {
  const tools = attributes.tools;
  if (!Array.isArray(tools)) return attributes;
  let toolsChars: number;
  try {
    toolsChars = JSON.stringify(tools)?.length ?? 0;
  } catch {
    return attributes;
  }
  if (toolsChars <= MAX_ATTRIBUTE_CHARS) return attributes;
  const slim = tools.map((tool) => {
    if (!tool || typeof tool !== "object") return tool;
    const { type, name, id } = tool as { type?: unknown; name?: unknown; id?: unknown };
    return id === undefined ? { type, name } : { type, name, id };
  });
  return { ...attributes, tools: slim, toolsChars };
}

function payloadCapFromEnv(): number {
  const raw = process.env.MASTRA_OBSERVABILITY_SPAN_PAYLOAD_CHARS;
  if (!raw) return MAX_PAYLOAD_CHARS;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed >= 1024 ? parsed : MAX_PAYLOAD_CHARS;
}

function truncate(value: string, max: number): string {
  if (value.length <= max) return value;
  return `${value.slice(0, max)}…[truncated ${value.length - max} chars]`;
}

/**
 * Head-and-tail truncation for span payloads. Both ends carry signal — the
 * head holds the system-prompt opening, the tail the latest turns / the
 * model's conclusion — so unlike attribute truncation this keeps a quarter of
 * the budget for the end. The result is a marked string, not parseable JSON;
 * the trace detail view renders it as text, which is what a 550 KB payload
 * effectively was anyway.
 */
export function truncatePayload(value: string, max: number): string {
  if (value.length <= max) return value;
  const head = Math.floor(max * 0.75);
  const tail = max - head;
  return `${value.slice(0, head)}…[trimmed ${value.length - max} chars]…${value.slice(value.length - tail)}`;
}

/**
 * Cap one span payload (`input` or `output`). Returns `null` when the value
 * is within budget (or unserializable — a payload we cannot measure is left
 * alone rather than guessed at); otherwise the replacement string and the
 * original serialized size.
 */
export function trimSpanPayload(
  value: unknown,
  max: number,
): { value: string; originalChars: number } | null {
  if (value === undefined || value === null) return null;
  let serialized: string;
  if (typeof value === "string") {
    serialized = value;
  } else {
    try {
      const json = JSON.stringify(value);
      if (json === undefined) return null;
      serialized = json;
    } catch {
      return null;
    }
  }
  if (serialized.length <= max) return null;
  // Already capped. Mastra runs the processors on the same live span at start
  // and again at end, and a capped value measures a marker's length over the
  // cap, so without this the second pass cut it again and replaced the
  // recorded original size with that of the first cut. Bounded, so a huge
  // value that merely quotes a marker is still capped.
  if (serialized.length <= max + TRIM_MARKER_SLACK && TRIM_MARKER.test(serialized)) return null;
  return { value: truncatePayload(serialized, max), originalChars: serialized.length };
}

/** What `truncatePayload` inserts — the same marker the legacy cap recognises. */
const TRIM_MARKER = /…\[trimmed \d+ chars\]…/;
/** Longest marker `truncatePayload` can insert, with room to spare. */
const TRIM_MARKER_SLACK = 64;

/**
 * Trim one attributes bag. Returns the same reference when nothing changed so
 * the processor can avoid touching spans it has no opinion about.
 */
export function trimSpanAttributes(
  attributes: Record<string, unknown>,
): Record<string, unknown> {
  let changed = false;
  const out: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(attributes)) {
    if (key === "instructions" && typeof value === "string") {
      // Replaced rather than merely capped: this one is duplicated per span
      // and fully recoverable from the agent version, so even a 2 KB cap would
      // cost tens of MB a week for nothing.
      if (value.length > INSTRUCTIONS_PREVIEW_CHARS) {
        out[key] = truncate(value, INSTRUCTIONS_PREVIEW_CHARS);
        out.instructionsChars = value.length;
        changed = true;
        continue;
      }
      out[key] = value;
      continue;
    }
    if (typeof value === "string" && value.length > MAX_ATTRIBUTE_CHARS) {
      out[key] = truncate(value, MAX_ATTRIBUTE_CHARS);
      changed = true;
      continue;
    }
    out[key] = value;
  }

  return changed ? out : attributes;
}

/**
 * Where core (≥1.72) keeps a channel run's reply target on the requestContext:
 * a plain object holding the live chat adapter and thread. Spans snapshot the
 * whole requestContext, so every span of a Lark/Slack/Teams run exported the
 * adapter — Lark `appSecret`, Slack `signingSecret` plus bot tokens as Map
 * keys, Teams `appPassword` — and hundreds of KB of SDK state. The key names
 * don't match `SensitiveDataFilter`'s list and Map keys never would, so it is
 * dropped outright (upstream: mastra-ai/mastra#25893, fixed after 1.75).
 */
export const CHANNEL_RENDER_CONTEXT_KEY = "__mastra_chat_channel_render";

/** Replace the channel render context on a span's requestContext with a marker. */
export function stripChannelRenderContext(span: { requestContext?: unknown }): void {
  const context = span.requestContext;
  if (!context || typeof context !== "object" || Array.isArray(context)) return;
  if (!(CHANNEL_RENDER_CONTEXT_KEY in context)) return;
  span.requestContext = {
    ...(context as Record<string, unknown>),
    [CHANNEL_RENDER_CONTEXT_KEY]: "[channel render context omitted]",
  };
}

/**
 * Mastra span-output processor applying the trim just before export. Runs
 * after `SensitiveDataFilter` so redaction still sees the original values.
 */
export class SpanAttributeTrimmer implements SpanOutputProcessor {
  readonly name = "agent-os-span-attribute-trimmer";
  private readonly maxPayloadChars: number;

  constructor(options?: { maxPayloadChars?: number }) {
    this.maxPayloadChars = options?.maxPayloadChars ?? payloadCapFromEnv();
  }

  process(span?: AnySpan): AnySpan | undefined {
    if (!span) return span;
    const mutable = span as {
      type?: unknown;
      attributes?: unknown;
      input?: unknown;
      output?: unknown;
      requestContext?: unknown;
    };
    stripChannelRenderContext(mutable);
    const type = typeof mutable.type === "string" ? mutable.type : "";

    // Payload sizes are recorded as attributes, so cap payloads first and let
    // the attribute pass below see the final bag.
    for (const field of ["input", "output"] as const) {
      const max =
        field === "input" && PROMPT_ECHO_SPAN_TYPES.has(type)
          ? Math.min(PROMPT_ECHO_INPUT_CHARS, this.maxPayloadChars)
          : this.maxPayloadChars;
      const capped = trimSpanPayload(mutable[field], max);
      if (!capped) continue;
      // Mutate in place: Mastra hands the processor the live span and expects
      // it back, and cloning an AnySpan would drop class identity the exporter
      // uses.
      mutable[field] = capped.value;
      const attributes =
        mutable.attributes && typeof mutable.attributes === "object" && !Array.isArray(mutable.attributes)
          ? (mutable.attributes as Record<string, unknown>)
          : {};
      mutable.attributes = { ...attributes, [`${field}Chars`]: capped.originalChars };
    }

    const attributes = mutable.attributes;
    if (!attributes || typeof attributes !== "object" || Array.isArray(attributes)) {
      return span;
    }
    const bag =
      type === "model_inference"
        ? slimToolDefinitions(attributes as Record<string, unknown>)
        : (attributes as Record<string, unknown>);
    const trimmed = trimSpanAttributes(bag);
    if (trimmed === attributes) return span;
    mutable.attributes = trimmed;
    return span;
  }

  async shutdown(): Promise<void> {
    // Stateless.
  }
}
