import { avatarPathFromLegacyUrl, isAvatarPath } from "@/lib/r2/user-avatars";

export type MacCloudProfile = { username?: string; avatarUrl?: string };

/** Transfer only saved profile fields. Account email and app defaults are never profile values. */
export function macCloudProfile(metadata: Record<string, unknown>, cloud: string): MacCloudProfile {
  const profile: MacCloudProfile = {};
  for (const candidate of [metadata.username, metadata.full_name, metadata.name]) {
    if (typeof candidate !== "string") continue;
    const name = candidate.trim().replace(/\s+/g, " ");
    if (name && name.length <= 48) {
      profile.username = name;
      break;
    }
  }

  const avatar = typeof metadata.avatar_url === "string" ? metadata.avatar_url.trim() : "";
  if (!avatar || avatar.length > 2048) return profile;
  const path = isAvatarPath(avatar) ? avatar : avatarPathFromLegacyUrl(avatar);
  if (path) {
    profile.avatarUrl = new URL(path, cloud).href;
  } else {
    try {
      const url = new URL(avatar);
      if (["https:", "http:"].includes(url.protocol) && !url.username && !url.password && url.href.length <= 2048) {
        profile.avatarUrl = url.href;
      }
    } catch {
      // An unusable cloud picture leaves the Mac's picture in place.
    }
  }
  return profile;
}
