/**
 * File-attachment tokens for discussion messages.
 *
 * A message that carries attachments stores them inside its body as opaque
 * tokens, the same trick the mention format plays (`@/lib/projects/mentions`):
 *
 *   `<file:8f1c…-uuid|report.pdf>`
 *
 * The ref is a `drive_objects` id — the composer uploaded the bytes to R2
 * through the attachment lane before sending, so by the time a token exists
 * the file is already durable. Posting it is what shows it: the preview opens
 * a file for everyone who can see a message its owner (or the agent that made
 * it) posted it in, and a token someone else typed opens nothing
 * (lib/chat/attachment-preview-rules.ts). The trailing `|name` is a
 * rendering hint only; readers resolve what they can and fall back to it.
 *
 * Riding inside `body` means attachments inherit everything the body already
 * has — threads, edits, deletes, pagination, notifications — with no schema
 * change, and surfaces that never learned about tokens still show something
 * readable.
 *
 * Pure module: no Supabase, no React, shared by the composer, the renderer,
 * and the server-side plain-text paths (notification previews, agent prompts).
 */

export type ParsedFileToken = {
  /** The `drive_objects` id the bytes live under. */
  id: string;
  /** Filename captured at attach time — a rendering hint, not authority. */
  name: string;
};

/** Matches one file token; `g` is applied by the callers that need it. */
const FILE_TOKEN = /<file:([0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})(?:\|([^>]{0,160}))?>/i;

const FILE_TOKEN_GLOBAL = new RegExp(FILE_TOKEN.source, "gi");

/** Build the token the composer appends for one uploaded attachment. */
export function formatFileToken(input: { id: string; name: string }): string {
  // `|` and `>` would terminate the token early — strip rather than escape so
  // the format stays trivially parseable (same rule as mention labels).
  const name = input.name.replace(/[|>\n]/g, " ").trim().slice(0, 160);
  return name ? `<file:${input.id}|${name}>` : `<file:${input.id}>`;
}

/** Every attachment in `body`, in document order, de-duplicated by id. */
export function parseFileTokens(body: string): ParsedFileToken[] {
  const seen = new Set<string>();
  const out: ParsedFileToken[] = [];
  for (const match of body.matchAll(FILE_TOKEN_GLOBAL)) {
    const id = match[1].toLowerCase();
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ id, name: match[2]?.trim() || "file" });
  }
  return out;
}

/**
 * The body without its file tokens — what the text renderer shows, with the
 * attachments rendered as their own block underneath. Collapses the whitespace
 * runs the removed tokens leave behind so a message that was only attachments
 * strips to an empty string.
 */
export function stripFileTokens(body: string): string {
  // Token-free bodies — the overwhelmingly common case — pass through
  // untouched, double spaces and all.
  if (!FILE_TOKEN.test(body)) return body;
  return body
    .replace(FILE_TOKEN_GLOBAL, " ")
    .replace(/[^\S\n]{2,}/g, " ")
    .replace(/[^\S\n]+$/gm, "")
    .trim();
}

/**
 * Replace tokens with `📎 name` for compact plain-text surfaces such as
 * notification previews. Never for an agent's prompt, context history
 * included: without the id, a file shared earlier — a long paste attached as
 * a text file, say — is one the agent can name but never open.
 */
export function fileTokensToPlainText(body: string): string {
  return body.replace(FILE_TOKEN_GLOBAL, (_token, _id: string, name?: string) => {
    return `📎 ${name?.trim() || "file"}`;
  });
}

/**
 * Replace tokens with a reference a mentioned agent can act on — in the
 * mentioning message and in the context history before it. The bytes are
 * not inlined into the prompt — the id names the workspace file, so an agent
 * with file/drive tools can fetch it, and one without still knows what was
 * shared.
 */
export function fileTokensToAgentText(body: string): string {
  return body.replace(FILE_TOKEN_GLOBAL, (_token, id: string, name?: string) => {
    return `[Attached file: ${name?.trim() || "file"} — drive_object_id: ${id.toLowerCase()}]`;
  });
}

/** Whether `body` carries at least one file token. */
export function hasFileTokens(body: string): boolean {
  return FILE_TOKEN.test(body);
}

const IMAGE_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "avif",
  "svg",
  "bmp",
]);

/**
 * Best-effort "render this one as a picture" call, from the only signal the
 * token carries — the filename. Wrong guesses degrade gracefully: the inline
 * preview endpoint serves the true content type, so a misjudged file shows as
 * a broken image chip at worst, never a wrong file.
 */
export function isImageFilename(name: string): boolean {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  return IMAGE_EXTENSIONS.has(ext);
}
