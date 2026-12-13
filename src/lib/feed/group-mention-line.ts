import type { Locale } from "@/lib/i18n/locales";
import { translate } from "@/lib/i18n/translate";

/**
 * The first line of the prompt an agent mentioned in a group starts from:
 * which group it is in. It leads with the group's name, the way the people in
 * it see it, and keeps the `#slug` beside it because that is the handle
 * `group_read` / `group_post` take. The slug alone can say nothing — it keeps
 * only ASCII, so 「群组2 仅成员」 is `#2` — and when the two agree the line
 * names the group once.
 */
export function groupMentionLine(locale: Locale, group: { slug: string; name: string }): string {
  const name = group.name.trim();
  if (!name || name === group.slug) {
    return translate(locale, "You were mentioned in the #{group} group of this agent computer's feed.", {
      group: group.slug,
    });
  }
  return translate(
    locale,
    'You were mentioned in the group "{name}" (#{group}) of this agent computer\'s feed.',
    { name, group: group.slug },
  );
}
