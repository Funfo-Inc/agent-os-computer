/**
 * What the approval card shows for the YouTube write tools — the upload as it
 * will appear on the channel, an edit's changes, a comment reply next to the
 * comment it answers, a moderation action, a deletion — instead of an
 * argument dump. Pure, so the card and its test share it. Mirrors the checks
 * in apps/mastra-runtime/src/tools/youtube.ts (a separate package); the
 * runtime is authoritative — this is only the preview a person approves.
 */

export const YOUTUBE_MAX_TITLE = 100;
export const YOUTUBE_MAX_DESCRIPTION_BYTES = 5000;

/** Category keys the tools accept, in the card's words. */
export const YOUTUBE_CATEGORY_LABELS: Record<string, string> = {
  film_animation: "Film & Animation",
  autos_vehicles: "Autos & Vehicles",
  music: "Music",
  pets_animals: "Pets & Animals",
  sports: "Sports",
  travel_events: "Travel & Events",
  gaming: "Gaming",
  people_blogs: "People & Blogs",
  comedy: "Comedy",
  entertainment: "Entertainment",
  news_politics: "News & Politics",
  howto_style: "Howto & Style",
  education: "Education",
  science_technology: "Science & Technology",
  nonprofits_activism: "Nonprofits & Activism",
};

export type YoutubePrivacyPreview = "public" | "unlisted" | "private" | "scheduled";

export type YoutubeUploadPreview = {
  kind: "upload";
  title: string;
  titleLength: number;
  titleTooLong: boolean;
  description: string;
  descriptionBytes: number;
  descriptionTooLong: boolean;
  tags: string[];
  privacy: YoutubePrivacyPreview;
  publishAt: string | null;
  madeForKids: boolean | null;
  synthetic: boolean | null;
  category: string;
  file: string;
  thumbnail: string | null;
  playlistId: string | null;
  notifySubscribers: boolean;
};

export type YoutubeUpdateChange = { field: string; value: string };

export type YoutubeUpdatePreview = { kind: "update"; video: string; changes: YoutubeUpdateChange[] };

export type YoutubeReplyPreview = {
  kind: "reply";
  replyingTo: string | null;
  author: string | null;
  text: string;
};

export type YoutubeModeratePreview = {
  kind: "moderate";
  action: "publish" | "hold" | "reject";
  count: number;
  banAuthor: boolean;
  reason: string | null;
};

export type YoutubeDeletePreview = { kind: "delete"; video: string; title: string | null; reason: string | null };

export type YoutubeApprovalPreview =
  | YoutubeUploadPreview
  | YoutubeUpdatePreview
  | YoutubeReplyPreview
  | YoutubeModeratePreview
  | YoutubeDeletePreview;

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function bool(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

function tagsOf(value: unknown): string[] {
  return Array.isArray(value)
    ? value
        .filter((item): item is string => typeof item === "string")
        .map((tag) => tag.trim().replace(/^#/, ""))
        .filter(Boolean)
    : [];
}

function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).length;
}

function privacyOf(raw: Record<string, unknown>): YoutubePrivacyPreview {
  if (str(raw.publish_at)) return "scheduled";
  return raw.privacy === "public" || raw.privacy === "unlisted" ? raw.privacy : "private";
}

/** The last path segment — the card names files, the full path sits in a tooltip. */
export function fileName(path: string): string {
  return path.split("/").filter(Boolean).pop() ?? path;
}

function uploadPreview(raw: Record<string, unknown>): YoutubeUploadPreview | null {
  const title = typeof raw.title === "string" ? raw.title.trim() : null;
  const file = str(raw.video);
  if (title === null || !file) return null;
  const description = typeof raw.description === "string" ? raw.description : "";
  const descriptionBytes = utf8Bytes(description);
  return {
    kind: "upload",
    title,
    titleLength: Array.from(title).length,
    titleTooLong: Array.from(title).length > YOUTUBE_MAX_TITLE,
    description,
    descriptionBytes,
    descriptionTooLong: descriptionBytes > YOUTUBE_MAX_DESCRIPTION_BYTES,
    tags: tagsOf(raw.tags),
    privacy: privacyOf(raw),
    publishAt: str(raw.publish_at),
    madeForKids: bool(raw.made_for_kids),
    synthetic: bool(raw.contains_synthetic_media),
    category: YOUTUBE_CATEGORY_LABELS[str(raw.category) ?? "people_blogs"] ?? "People & Blogs",
    file,
    thumbnail: str(raw.thumbnail),
    playlistId: str(raw.playlist_id),
    notifySubscribers: raw.notify_subscribers !== false,
  };
}

function updatePreview(raw: Record<string, unknown>): YoutubeUpdatePreview | null {
  const video = str(raw.video);
  if (!video) return null;
  const changes: YoutubeUpdateChange[] = [];
  const add = (field: string, value: string | null) => {
    if (value !== null) changes.push({ field, value });
  };
  add("title", typeof raw.title === "string" ? raw.title.trim() : null);
  add("description", typeof raw.description === "string" ? raw.description : null);
  if (Array.isArray(raw.tags)) add("tags", tagsOf(raw.tags).join(", "));
  add("category", str(raw.category) ? (YOUTUBE_CATEGORY_LABELS[str(raw.category)!] ?? str(raw.category)) : null);
  if (str(raw.publish_at)) add("publish_at", str(raw.publish_at));
  else add("privacy", str(raw.privacy));
  if (bool(raw.made_for_kids) !== null) add("made_for_kids", String(raw.made_for_kids));
  if (bool(raw.contains_synthetic_media) !== null) add("contains_synthetic_media", String(raw.contains_synthetic_media));
  add("thumbnail", str(raw.thumbnail));
  add("language", str(raw.language));
  return { kind: "update", video, changes };
}

/** Read a YouTube tool's arguments into what the approval card shows; null when they aren't one. */
export function youtubeApprovalPreview(toolName: string, args: unknown): YoutubeApprovalPreview | null {
  if (!toolName.startsWith("youtube_")) return null;
  if (!args || typeof args !== "object") return null;
  const raw = args as Record<string, unknown>;
  switch (toolName) {
    case "youtube_upload":
      return uploadPreview(raw);
    case "youtube_update_video":
      return updatePreview(raw);
    case "youtube_comment_reply": {
      const text = typeof raw.text === "string" ? raw.text.trim() : null;
      if (!text) return null;
      return { kind: "reply", replyingTo: str(raw.replying_to), author: str(raw.replying_to_author), text };
    }
    case "youtube_comment_moderate": {
      const action = raw.action;
      if (action !== "publish" && action !== "hold" && action !== "reject") return null;
      const ids = Array.isArray(raw.comment_ids) ? raw.comment_ids.filter((id) => typeof id === "string") : [];
      return { kind: "moderate", action, count: ids.length, banAuthor: raw.ban_author === true, reason: str(raw.reason) };
    }
    case "youtube_delete_video": {
      const video = str(raw.video);
      if (!video) return null;
      return { kind: "delete", video, title: str(raw.title), reason: str(raw.reason) };
    }
    default:
      return null;
  }
}
