/**
 * Uploaded profile pictures: where they live in R2 and the app path that
 * serves them.
 *
 * They used to be read straight off the bucket's public `r2.dev` URL. Public
 * access on R2 covers the whole bucket, so that switch also exposed every
 * tenant's Drive files, run logs and traces to anyone who could name a key;
 * it is off now and the bucket has no public access at all. Pictures are
 * served by `GET /api/avatars/<userId>/<file>` instead, which reads exactly
 * one key shape — `user-avatars/<uuid>/<uuid>.<png|jpg|webp>` — and nothing
 * else in the bucket.
 *
 * The stored `avatar_url` is the RELATIVE path, so it renders from whichever
 * host shows it (production, a preview, localhost — they share one bucket),
 * like the r2.dev URL did.
 */

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const FILE_RE = new RegExp(`^${UUID}\\.(png|jpg|webp)$`);
const USER_RE = new RegExp(`^${UUID}$`);
const PATH_RE = new RegExp(`^/api/avatars/(${UUID})/(${UUID}\\.(?:png|jpg|webp))$`);
const LEGACY_RE = new RegExp(
  `^https://pub-[0-9a-f]{32}\\.r2\\.dev/user-avatars/(${UUID})/(${UUID}\\.(?:png|jpg|webp))$`,
);

export type AvatarImageType = "image/png" | "image/jpeg" | "image/webp";

const EXTENSION_BY_TYPE: Record<AvatarImageType, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
};

const TYPE_BY_EXTENSION: Record<string, AvatarImageType> = {
  png: "image/png",
  jpg: "image/jpeg",
  webp: "image/webp",
};

export function avatarExtension(type: AvatarImageType): string {
  return EXTENSION_BY_TYPE[type];
}

/** `null` unless both segments are exactly the shape uploads produce. */
export function avatarObjectKey(userId: string, file: string): string | null {
  const id = userId.toLowerCase();
  const name = file.toLowerCase();
  if (!USER_RE.test(id) || !FILE_RE.test(name)) return null;
  return `user-avatars/${id}/${name}`;
}

export function avatarContentType(file: string): AvatarImageType | null {
  return TYPE_BY_EXTENSION[file.toLowerCase().split(".").pop() ?? ""] ?? null;
}

export function avatarPath(userId: string, file: string): string {
  return `/api/avatars/${userId.toLowerCase()}/${file.toLowerCase()}`;
}

/** Whether a stored `avatar_url` is one of our own served pictures. */
export function isAvatarPath(value: string): boolean {
  return PATH_RE.test(value);
}

/**
 * The served path for a picture saved under the retired public URL, or null
 * for anything else (a Google/GitHub picture, a pasted link, our new path).
 */
export function avatarPathFromLegacyUrl(value: string): string | null {
  const match = LEGACY_RE.exec(value.trim().toLowerCase());
  return match ? avatarPath(match[1]!, match[2]!) : null;
}

/**
 * The real image type from the file's first bytes, or null. The browser's
 * declared type is a claim; these bytes are what a viewer would render.
 */
export function sniffAvatarImage(bytes: Uint8Array): AvatarImageType | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  return null;
}
