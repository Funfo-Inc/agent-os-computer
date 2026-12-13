import type { MentionDirectory } from "@/components/shell/types";

/**
 * The people a composer may offer as `@` targets or as a remembered recipient:
 * everyone in the directory except the signed-in user. Mentioning yourself
 * addresses nobody (the notification fan-out already drops the author), so
 * the pickers never suggest it.
 */
export function mentionablePeople(
  directory: Pick<MentionDirectory, "people" | "callerUserId">,
): MentionDirectory["people"] {
  const self = directory.callerUserId ?? null;
  return self ? directory.people.filter((person) => person.userId !== self) : directory.people;
}
