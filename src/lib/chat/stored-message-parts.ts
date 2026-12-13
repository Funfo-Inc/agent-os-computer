import "server-only";

/**
 * Shape-tolerant readers for messages as Mastra memory stores them.
 *
 * Shared by the session messages route (full transcript hydration) and the
 * lazy attachment route (which re-locates a single stored message to stream
 * one inline `data:` part). Keep these free of route-specific policy — they
 * only answer "where are the parts / the text / the inline bytes in this
 * stored row".
 */

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function stringField(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

export function parseJsonValue(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (!trimmed || (trimmed[0] !== "{" && trimmed[0] !== "[")) return value;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return value;
  }
}

/**
 * Every array of message-ish rows a runtime memory response may carry, in
 * preference order. Mastra has answered with `{ messages, uiMessages }`,
 * bare arrays, and nested `{ thread: { messages } }` shapes across versions —
 * callers try each collection until one yields usable rows.
 */
export function collectMessageCollections(body: unknown): unknown[][] {
  if (Array.isArray(body)) return [body];
  if (!body || typeof body !== "object") return [];
  const obj = body as Record<string, unknown>;
  const direct = [
    obj.uiMessages,
    obj.messages,
    obj.items,
    obj.data,
    obj.result,
    obj.records,
  ].filter(Array.isArray);
  const nested = [obj.thread, obj.memory, obj.response, obj.payload]
    .flatMap(collectMessageCollections);
  return [...direct, ...nested];
}

export function extractParts(m: Record<string, unknown>): Record<string, unknown>[] {
  const content = m.content;
  const parsedContent = parseJsonValue(content);
  if (parsedContent !== content && parsedContent !== null) {
    return extractParts({ ...m, content: parsedContent });
  }
  if (content && typeof content === "object" && !Array.isArray(content)) {
    const parts = (content as Record<string, unknown>).parts;
    if (Array.isArray(parts)) return parts.filter(isRecord);
  }
  const topParts = m.parts;
  if (Array.isArray(topParts)) return topParts.filter(isRecord);
  return [];
}

/** A `data:<mime>;base64,…` URL from a stored part source, or null. */
export function dataUrlFromSource(value: unknown): string | null {
  if (typeof value === "string" && value.startsWith("data:")) return value;
  if (isRecord(value)) {
    const href = stringField(value.href) ?? stringField(value.url);
    if (href && href.startsWith("data:")) return href;
  }
  return null;
}

/**
 * The inline `data:` URL carried by an image/file part, or null for parts
 * whose source is a real URL (or no attachment part at all). Mirrors the
 * source-field precedence used when hydrating transcript attachments.
 */
export function dataUrlFromPart(part: Record<string, unknown>): string | null {
  const type = stringField(part.type);
  if (type !== "image" && type !== "file") return null;
  const source =
    type === "image" ? part.image : part.data ?? part.file ?? part.url;
  return dataUrlFromSource(source);
}

export function mimeTypeFromDataUrl(dataUrl: string): string | null {
  const match = /^data:([^;,]+)[;,]/.exec(dataUrl);
  return match?.[1] ?? null;
}
