// The `show_html` chat block: how the thread page reads an agent-authored HTML
// page out of a tool call (docs/plans/show-html-tool.md).
//
// The tool itself was retired in runtime 0.80.0 — agents write `.html` files
// the workspace previews instead — but every block an agent made before that
// is a tool call in a stored transcript, and this module is what still renders
// them. Do not delete it while those threads exist.
//
// Like `show_qr`, the block is rendered entirely from the tool-call ARGUMENTS —
// nothing is stored on the control plane and nothing is fetched, so a block
// re-renders from the persisted transcript on reload with no extra plumbing.
// Client-safe (no "server-only" imports): the chat card is a client component.

import { htmlByteLength, validateSandboxedHtml } from "@/lib/html-sandbox";

/** Tool id the runtime registered for the block until 0.80.0 (it still appears in old transcripts). */
export const SHOW_HTML_TOOL_ID = "show_html";

/**
 * Byte cap for one block — the value the retired runtime tool enforced
 * (`SHOW_HTML_MAX_BYTES`, 32 KB), kept so stored blocks render exactly as they
 * did: the args reach the browser whatever the tool answered, so this side
 * still refuses to RENDER an oversized one.
 */
export const SHOW_HTML_BLOCK_MAX_BYTES = 32 * 1024;

/** Longest title we put in the block header before truncating in CSS. */
const TITLE_MAX_CHARS = 120;

export type HtmlBlockArgs =
  /** No usable document in the args (yet) — nothing to render. */
  | { state: "empty"; title: string | null }
  /** A document within the cap, ready for the sandboxed frame. */
  | { state: "ready"; html: string; title: string | null; bytes: number }
  /** Args carried something we will not render (oversized document). */
  | { state: "rejected"; reason: string; title: string | null };

/**
 * Read `{ html, title }` out of a `show_html` call's arguments. The model
 * writes them, so everything is untrusted and possibly partial (args stream in
 * token by token): accept only a string `html` within the cap, and a short
 * string `title`.
 */
export function htmlBlockFromToolArgs(parameters: unknown): HtmlBlockArgs {
  const params =
    parameters && typeof parameters === "object" && !Array.isArray(parameters)
      ? (parameters as Record<string, unknown>)
      : {};
  const rawTitle = params.title;
  const title =
    typeof rawTitle === "string" && rawTitle.trim().length > 0
      ? rawTitle.trim().slice(0, TITLE_MAX_CHARS)
      : null;

  const validated = validateSandboxedHtml(params.html, {
    maxBytes: SHOW_HTML_BLOCK_MAX_BYTES,
    field: "html",
    label: "32 KB",
  });
  if (!validated.ok) return { state: "rejected", reason: validated.error, title };
  if (!validated.html) return { state: "empty", title };
  // Plain text / markdown is not a block: the runtime already refuses it, and
  // rendering it in a frame would look like a broken card.
  if (!validated.html.includes("<")) return { state: "empty", title };
  return {
    state: "ready",
    html: validated.html,
    title,
    bytes: htmlByteLength(validated.html),
  };
}
