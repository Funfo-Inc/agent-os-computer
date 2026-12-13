/**
 * What the approval card shows for a `linkedin_post` / `linkedin_edit_post`
 * call: the post text as it will appear, its length against LinkedIn's 3,000,
 * where LinkedIn cuts it off behind "…see more", who can see it, and what it
 * carries. Pure, so the card and its test share it. Mirrors the checks in
 * apps/mastra-runtime/src/tools/linkedin.ts (a separate package); the runtime
 * is authoritative — this is only the preview a person approves.
 */

export const LINKEDIN_MAX_COMMENTARY = 3000;

/**
 * About how much of a post LinkedIn's feed shows before "…see more" (two to
 * three lines on desktop). A guide for the person approving, not a limit.
 */
export const LINKEDIN_SEE_MORE_AT = 210;

export type LinkedinAttachmentPreview =
  | { type: "images"; paths: string[] }
  | { type: "document"; path: string; title: string }
  | { type: "video"; path: string; title: string | null }
  | { type: "link"; url: string; title: string | null }
  | { type: "poll"; question: string; options: string[]; duration: string };

export type LinkedinPostPreview = {
  /** `post` publishes; `edit` replaces the text of `target`. */
  mode: "post" | "edit";
  text: string;
  length: number;
  tooLong: boolean;
  /** Index where the feed's "…see more" cut falls, or null when it all shows. */
  foldAt: number | null;
  visibility: "PUBLIC" | "CONNECTIONS";
  attachment: LinkedinAttachmentPreview | null;
  target: string | null;
};

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

/** The feed folds at a line break or a word near the cut, never mid-word. */
export function linkedinFoldIndex(text: string): number | null {
  if (text.length <= LINKEDIN_SEE_MORE_AT) {
    // Three or more line breaks fold earlier: the feed shows about three lines.
    const lines = text.split("\n");
    if (lines.length <= 3) return null;
    return lines.slice(0, 3).join("\n").length;
  }
  const lines = text.slice(0, LINKEDIN_SEE_MORE_AT).split("\n");
  if (lines.length > 3) return lines.slice(0, 3).join("\n").length;
  const space = text.lastIndexOf(" ", LINKEDIN_SEE_MORE_AT);
  return space > LINKEDIN_SEE_MORE_AT * 0.6 ? space : LINKEDIN_SEE_MORE_AT;
}

function attachmentOf(raw: Record<string, unknown>): LinkedinAttachmentPreview | null {
  const images = strings(raw.images);
  if (images.length) return { type: "images", paths: images };
  const document = raw.document as Record<string, unknown> | null | undefined;
  if (document && typeof document === "object" && str(document.path)) {
    return { type: "document", path: str(document.path)!, title: str(document.title) ?? "" };
  }
  const video = raw.video as Record<string, unknown> | null | undefined;
  if (video && typeof video === "object" && str(video.path)) {
    return { type: "video", path: str(video.path)!, title: str(video.title) };
  }
  const link = raw.link as Record<string, unknown> | null | undefined;
  if (link && typeof link === "object" && str(link.url)) {
    return { type: "link", url: str(link.url)!, title: str(link.title) };
  }
  const poll = raw.poll as Record<string, unknown> | null | undefined;
  if (poll && typeof poll === "object" && str(poll.question)) {
    return {
      type: "poll",
      question: str(poll.question)!,
      options: strings(poll.options),
      duration: str(poll.duration) ?? "SEVEN_DAYS",
    };
  }
  return null;
}

/** Read a LinkedIn tool's arguments into what the approval card shows; null when they aren't one. */
export function linkedinPostPreview(toolName: string, args: unknown): LinkedinPostPreview | null {
  if (toolName !== "linkedin_post" && toolName !== "linkedin_edit_post") return null;
  if (!args || typeof args !== "object") return null;
  const raw = args as Record<string, unknown>;
  if (typeof raw.text !== "string") return null;
  const text = raw.text;
  const edit = toolName === "linkedin_edit_post";
  return {
    mode: edit ? "edit" : "post",
    text,
    length: text.length,
    tooLong: text.length > LINKEDIN_MAX_COMMENTARY,
    foldAt: linkedinFoldIndex(text),
    visibility: raw.visibility === "CONNECTIONS" ? "CONNECTIONS" : "PUBLIC",
    attachment: edit ? null : attachmentOf(raw),
    target: edit ? str(raw.post) : null,
  };
}
