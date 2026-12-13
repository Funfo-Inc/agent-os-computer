// Agent profile HTML (docs/plans/agent-profile-html.md): a self-contained
// presentation the workspace admin agent generates when it creates or updates
// an agent, stored in `agents.profile_html` and rendered on the agent chat
// page's profile card.
//
// The trust model, the composer, and the byte-cap validator are shared with
// every other agent-authored-HTML surface (the `show_html` chat block) and
// live in `src/lib/html-sandbox.ts` — read that header for WHY this is safe.
// This module is the profile-specific face of it: the 64 KB cap and the
// `profileHtml` wording the admin tools and the editor API return verbatim.
//
// Shared by client (render) and server (write-path validation) — keep this
// module free of "server-only" and browser-only APIs.

import {
  agentPinnedHue,
  blobMark,
  brandMark,
  markAccent,
  specialistKeyForAgentSlug,
} from "@/components/agent-art/blob";
import {
  SANDBOXED_HTML_CSP,
  SANDBOXED_HTML_HEIGHT_MESSAGE,
  composeSandboxedHtmlDoc,
  htmlByteLength,
  validateSandboxedHtml,
} from "@/lib/html-sandbox";
import { isAdminAgentSlug } from "@/lib/mastra/default-agents";

/** Hard cap for stored profile HTML, enforced at every write path. */
export const AGENT_PROFILE_HTML_MAX_BYTES = 64 * 1024;

/** UTF-8 byte length (the cap is about storage/transfer size, not characters). */
export function profileHtmlByteLength(html: string): number {
  return htmlByteLength(html);
}

/**
 * Validate a profile-HTML write. `null` (clear the profile) is always valid;
 * a non-string or an oversized document is rejected with a message suitable
 * for returning verbatim from an API route or tool error.
 */
export function validateProfileHtml(
  value: unknown,
): { ok: true; profileHtml: string | null } | { ok: false; error: string } {
  const result = validateSandboxedHtml(value, {
    maxBytes: AGENT_PROFILE_HTML_MAX_BYTES,
    field: "profileHtml",
    label: "64 KB",
  });
  return result.ok ? { ok: true, profileHtml: result.html } : result;
}

/** @see SANDBOXED_HTML_CSP — the no-network CSP every composed document carries. */
export const PROFILE_DOC_CSP = SANDBOXED_HTML_CSP;

/** @see SANDBOXED_HTML_HEIGHT_MESSAGE — content-height postMessage type. */
export const PROFILE_HEIGHT_MESSAGE = SANDBOXED_HTML_HEIGHT_MESSAGE;

/** @see composeSandboxedHtmlDoc — wraps stored profile HTML for `srcDoc`. */
export function composeProfileDoc(
  profileHtml: string,
  options: { dark?: boolean; overflow?: "auto" | "hidden"; headCss?: string | null } = {},
): string {
  return composeSandboxedHtmlDoc(profileHtml, options);
}

/**
 * The custom properties every profile document is handed, so a card can be
 * painted in the colour of the agent it belongs to.
 *
 * The profile renders in a frame directly under the agent's avatar, and until
 * this existed the two had nothing to do with each other: the avatar's hue is
 * hashed from the slug (or pinned by a specialist template) inside the app,
 * while the card's palette was invented by whichever agent authored the HTML.
 * A card cannot compute the hash, so the host hands it the answer instead —
 * the `agent-profile` skill tells authors to build on these rather than pick
 * a palette out of the air.
 *
 * Injected into the document HEAD, so a card that wants its own colour for a
 * given element still wins (see `composeSandboxedHtmlDoc`).
 */
export const PROFILE_ACCENT_VARS = [
  "--agent-hue",
  "--agent-accent",
  "--agent-accent-soft",
  "--agent-accent-line",
] as const;

/**
 * Accent tokens for an agent's profile document, as a CSS string for
 * `composeProfileDoc`'s `headCss`. Light theme on `:root`, dark under
 * `html.dark` — the same convention the composed document stamps for the app
 * theme, and the one the skill documents.
 *
 * Returns `null` for an agent with no resolvable mark, which leaves the
 * document exactly as it renders today rather than handing it a wrong colour.
 */
export function profileAccentCss(agent: {
  slug?: string | null;
  name?: string | null;
  isLeader?: boolean;
  templateId?: string | null;
}): string | null {
  const slug = (agent.slug ?? "").replace(/^@/, "").trim();
  const seed = slug || agent.name || "";
  if (!seed) return null;
  const mark =
    agent.isLeader || isAdminAgentSlug(slug.toLowerCase())
      ? brandMark()
      : blobMark(seed, specialistKeyForAgentSlug(slug, agent.templateId), agentPinnedHue(slug, agent.name));
  const a = markAccent(mark);
  return (
    `:root{--agent-hue:${a.hue};--agent-accent:${a.accent};` +
    `--agent-accent-soft:${a.accentSoft};--agent-accent-line:${a.accentLine}}` +
    `html.dark{--agent-accent:${a.darkAccent};` +
    `--agent-accent-soft:${a.darkAccentSoft};--agent-accent-line:${a.darkAccentLine}}`
  );
}
