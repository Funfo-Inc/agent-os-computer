// A provider's stream error, in words.
//
// A failing model stream hands over its error in three shapes: an Error whose
// message is the provider's JSON envelope, the envelope as a plain object, or
// plain text. `String()` on the object is "[object Object]", which is how a
// provider refusing a request (OpenAI's `cyber_policy`) reached an evaluation
// report as "The test could not finish: [object Object]" with nothing to act on.

const FALLBACK_MESSAGE = "the model stream failed";
const MAX_RAW_CHARS = 1000;

export type ModelErrorEnvelope = { code: string | null; message: string | null };

/**
 * Pull the provider error envelope out of a raw error string, if there is
 * one. Handles both a bare JSON message and prefixed forms ("529 {...}") by
 * parsing from the first `{`. Returns the innermost code/type and human
 * message, or null when the string isn't an envelope.
 */
export function extractErrorEnvelope(raw: string): ModelErrorEnvelope | null {
  const start = raw.indexOf("{");
  if (start === -1) return null;
  try {
    const parsed: unknown = JSON.parse(raw.slice(start));
    if (!parsed || typeof parsed !== "object") return null;
    const top = parsed as Record<string, unknown>;
    const inner =
      top.error && typeof top.error === "object" ? (top.error as Record<string, unknown>) : top;
    const code =
      typeof inner.code === "string" && inner.code
        ? inner.code
        : typeof inner.type === "string" && inner.type
          ? inner.type
          : null;
    const message = typeof inner.message === "string" && inner.message ? inner.message : null;
    return code || message ? { code, message } : null;
  } catch {
    return null;
  }
}

function rawErrorText(error: unknown): string | null {
  if (error === null || error === undefined) return null;
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  try {
    return JSON.stringify(error) ?? null;
  } catch {
    return null;
  }
}

/**
 * The human sentence and wire code of any stream error. An envelope can sit
 * inside another one's `message` (an Error wrapping the provider's JSON, then
 * serialized), so a message that is itself an envelope is opened once more.
 */
export function describeModelStreamError(error: unknown): { message: string; code: string | null } {
  const raw = rawErrorText(error)?.trim() || null;
  if (!raw) return { message: FALLBACK_MESSAGE, code: null };
  const outer = extractErrorEnvelope(raw);
  const nested = outer?.message ? extractErrorEnvelope(outer.message) : null;
  const envelope = nested?.message ? nested : outer;
  const code = envelope?.code && envelope.code !== "error" ? envelope.code : null;
  return { message: envelope?.message ?? raw.slice(0, MAX_RAW_CHARS), code };
}

/** One line for a report or a log: `cyber_policy: This content was flagged…`. */
export function modelStreamErrorText(error: unknown): string {
  const { message, code } = describeModelStreamError(error);
  return code ? `${code}: ${message}` : message;
}

/**
 * The Error to throw for a stream's `error` part. An Error that already reads
 * well is returned as it came, stack and all; anything else becomes one that
 * reads well, with the original as its `cause`.
 */
export function toModelStreamError(error: unknown): Error {
  const text = modelStreamErrorText(error);
  if (error instanceof Error && error.message === text) return error;
  return new Error(text, { cause: error });
}
