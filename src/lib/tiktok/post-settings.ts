/**
 * TikTok's posting screen, as rules (docs/channels are not involved: this is
 * the approval card for `tiktok_post`). TikTok's Content Sharing Guidelines
 * (developers.tiktok.com/doc/content-sharing-guidelines) say what the screen
 * must do; an app that skips any of it fails TikTok's audit:
 *
 *   - show the account's nickname, from creator info asked fresh for the screen
 *   - who can see the post: chosen by the person from the options TikTok
 *     returned, with NO default
 *   - comments, Duet, Stitch: off until the person turns each on; greyed out
 *     when the account has it switched off
 *   - commercial content: a toggle, off by default; when on, at least one of
 *     "Your brand" and "Branded content" must be ticked before posting
 *   - branded content can't be visible only to the owner
 *   - the consent sentence, with its links, above the button
 *   - the caption stays editable
 *
 * No I/O, no Node APIs and no React here: the card (in the browser), its
 * route and the tests share this. The key the settings are stored under is
 * in post-key.ts, which needs Node's crypto.
 */
export const TIKTOK_POST_TOOL = "tiktok_post";

export const TIKTOK_PRIVACY_LEVELS = [
  "PUBLIC_TO_EVERYONE",
  "MUTUAL_FOLLOW_FRIENDS",
  "FOLLOWER_OF_CREATOR",
  "SELF_ONLY",
] as const;
export type TiktokPrivacyLevel = (typeof TIKTOK_PRIVACY_LEVELS)[number];

/** English labels, as TikTok names them; the card translates them. */
export const TIKTOK_PRIVACY_LABELS: Record<TiktokPrivacyLevel, string> = {
  PUBLIC_TO_EVERYONE: "Everyone",
  MUTUAL_FOLLOW_FRIENDS: "Friends",
  FOLLOWER_OF_CREATOR: "Followers",
  SELF_ONLY: "Only me",
};

export const TIKTOK_MAX_CAPTION_UNITS = 2200;

export const TIKTOK_MUSIC_USAGE_URL = "https://www.tiktok.com/legal/page/global/music-usage-confirmation/en";
export const TIKTOK_BRANDED_CONTENT_URL = "https://www.tiktok.com/legal/page/global/bc-policy/en";

/** What the person chose on the card for one post. */
export type TiktokPostSettings = {
  privacyLevel: TiktokPrivacyLevel;
  allowComment: boolean;
  allowDuet: boolean;
  allowStitch: boolean;
  yourBrand: boolean;
  brandedContent: boolean;
  /** The caption as the person left it. */
  caption: string;
};

/** What the account may do right now, as the card needs it. */
export type TiktokCreatorOptions = {
  nickname: string;
  username: string | null;
  privacyOptions: TiktokPrivacyLevel[];
  commentDisabled: boolean;
  duetDisabled: boolean;
  stitchDisabled: boolean;
  maxSeconds: number | null;
};

export function creatorOptionsFromApi(data: Record<string, unknown> | null | undefined): TiktokCreatorOptions {
  const options = Array.isArray(data?.privacy_level_options) ? data.privacy_level_options : [];
  return {
    nickname: typeof data?.creator_nickname === "string" ? data.creator_nickname : "",
    username: typeof data?.creator_username === "string" ? data.creator_username : null,
    privacyOptions: TIKTOK_PRIVACY_LEVELS.filter((level) => options.includes(level)),
    commentDisabled: data?.comment_disabled === true,
    duetDisabled: data?.duet_disabled === true,
    stitchDisabled: data?.stitch_disabled === true,
    maxSeconds: typeof data?.max_video_post_duration_sec === "number" ? data.max_video_post_duration_sec : null,
  };
}

/** The card's form, before it is complete. `privacyLevel` starts empty on purpose. */
export type TiktokPostForm = {
  privacyLevel: TiktokPrivacyLevel | "";
  allowComment: boolean;
  allowDuet: boolean;
  allowStitch: boolean;
  commercial: boolean;
  yourBrand: boolean;
  brandedContent: boolean;
  caption: string;
};

/** The screen as it opens: nothing chosen for the person. */
export function emptyTiktokPostForm(caption: string): TiktokPostForm {
  return {
    privacyLevel: "",
    allowComment: false,
    allowDuet: false,
    allowStitch: false,
    commercial: false,
    yourBrand: false,
    brandedContent: false,
    caption,
  };
}

export type TiktokFormProblem =
  | "choose-privacy"
  | "privacy-unavailable"
  | "choose-commercial"
  | "branded-private"
  | "caption-too-long";

/** Why the post can't be approved yet, or null. The card disables its button on any of these. */
export function tiktokFormProblem(form: TiktokPostForm, creator: TiktokCreatorOptions): TiktokFormProblem | null {
  if (!form.privacyLevel) return "choose-privacy";
  if (!creator.privacyOptions.includes(form.privacyLevel)) return "privacy-unavailable";
  if (form.commercial && !form.yourBrand && !form.brandedContent) return "choose-commercial";
  if (form.commercial && form.brandedContent && form.privacyLevel === "SELF_ONLY") return "branded-private";
  if (form.caption.length > TIKTOK_MAX_CAPTION_UNITS) return "caption-too-long";
  return null;
}

/** The label TikTok will put on the post, or null. */
export function tiktokCommercialLabel(form: Pick<TiktokPostForm, "commercial" | "yourBrand" | "brandedContent">): string | null {
  if (!form.commercial) return null;
  if (form.brandedContent) return "Paid partnership";
  if (form.yourBrand) return "Promotional content";
  return null;
}

/** Which consent sentence applies: branded content adds TikTok's Branded Content Policy. */
export function tiktokConsentKind(form: Pick<TiktokPostForm, "commercial" | "brandedContent">): "music" | "branded" {
  return form.commercial && form.brandedContent ? "branded" : "music";
}

/** A complete form as the settings the tool reads. An interaction the account has off stays off. */
export function settingsFromForm(form: TiktokPostForm, creator: TiktokCreatorOptions): TiktokPostSettings | null {
  if (tiktokFormProblem(form, creator) !== null || !form.privacyLevel) return null;
  return {
    privacyLevel: form.privacyLevel,
    allowComment: form.allowComment && !creator.commentDisabled,
    allowDuet: form.allowDuet && !creator.duetDisabled,
    allowStitch: form.allowStitch && !creator.stitchDisabled,
    yourBrand: form.commercial && form.yourBrand,
    brandedContent: form.commercial && form.brandedContent,
    caption: form.caption,
  };
}

/** Settings as they arrive over the wire, checked field by field. */
export function parseTiktokPostSettings(value: unknown): TiktokPostSettings | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (typeof v.privacyLevel !== "string" || !(TIKTOK_PRIVACY_LEVELS as readonly string[]).includes(v.privacyLevel)) return null;
  if (typeof v.caption !== "string" || v.caption.length > TIKTOK_MAX_CAPTION_UNITS) return null;
  const settings: TiktokPostSettings = {
    privacyLevel: v.privacyLevel as TiktokPrivacyLevel,
    allowComment: v.allowComment === true,
    allowDuet: v.allowDuet === true,
    allowStitch: v.allowStitch === true,
    yourBrand: v.yourBrand === true,
    brandedContent: v.brandedContent === true,
    caption: v.caption,
  };
  if (settings.brandedContent && settings.privacyLevel === "SELF_ONLY") return null;
  return settings;
}

/** The agent's arguments for a `tiktok_post` call, from an approval's stored preview. */
export function tiktokPostArgs(args: unknown): { video: string; caption: string; aiGenerated: boolean } | null {
  if (!args || typeof args !== "object") return null;
  const a = args as Record<string, unknown>;
  if (typeof a.video !== "string" || !a.video) return null;
  return {
    video: a.video,
    caption: typeof a.caption === "string" ? a.caption : "",
    aiGenerated: a.ai_generated === true,
  };
}

/** The file name of a workspace path, for showing which video this is. */
export function videoFileName(path: string): string {
  return path.split("/").filter(Boolean).pop() ?? path;
}

/** Old and new agents both return the standalone form URL. Extract only its
 * identifier so chat always fetches and submits to the local signed-in API. */
export function tiktokFormIdFromResult(result: unknown): string | null {
  if (typeof result !== "object" || !result || !("status" in result) || result.status !== "form_ready" ||
      !("url" in result) || typeof result.url !== "string") return null;
  try {
    const url = new URL(result.url);
    return /^\/app\/tiktok\/posts\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\/?$/i.exec(url.pathname)?.[1] ?? null;
  } catch {
    return null;
  }
}
