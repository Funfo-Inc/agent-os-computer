export function feedNotificationRecipients({
  recipients,
  audience,
  preferences,
  authorUserId,
  mentionsOnly,
}: {
  recipients: Iterable<string>;
  audience: ReadonlySet<string>;
  preferences: { user_id: string; mode: string }[];
  authorUserId?: string | null;
  mentionsOnly: boolean;
}): Set<string> {
  const result = new Set(recipients);
  for (const preference of preferences) {
    if (preference.mode === "all" && !mentionsOnly)
      result.add(preference.user_id);
    if (preference.mode === "mute") result.delete(preference.user_id);
  }
  for (const user of result)
    if (user === authorUserId || !audience.has(user)) result.delete(user);
  return result;
}
