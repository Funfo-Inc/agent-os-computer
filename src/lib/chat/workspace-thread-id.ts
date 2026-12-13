const SESSION_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Map a chat selection or URL `thread` param to a Mastra workspace session folder.
 * Synthetic agent placeholders (`cv_agent_<slug>`) and legacy `cv_thread_*` ids
 * are not backed by `users/<user>/workspace/<sessionId>/` on disk.
 */
export function resolveWorkspaceThreadId(
  raw: string | null | undefined,
): string | undefined {
  const id = raw?.trim();
  if (!id) return undefined;
  if (id.startsWith("cv_agent_") || id.startsWith("cv_thread_")) return undefined;
  if (SESSION_UUID_RE.test(id)) return id;
  return undefined;
}
