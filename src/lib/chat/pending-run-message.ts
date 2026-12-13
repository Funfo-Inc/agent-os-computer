/** Convert only the submitted user content, never the run's private context. */
export function pendingRunUserMessage(run: {
  id: string;
  createdAt: string;
  messages: unknown;
}): Record<string, unknown> | null {
  if (!Array.isArray(run.messages)) return null;
  const message = run.messages.findLast(
    (value: unknown) => value != null && typeof value === "object" &&
      (value as Record<string, unknown>).role === "user",
  ) as Record<string, unknown> | undefined;
  if (!message) return null;
  const content = message.content;
  if (typeof content !== "string" && !Array.isArray(content)) return null;
  return {
    id: `pending_user_${run.id}`,
    role: "user",
    createdAt: run.createdAt,
    // The existing history normalizer reads text and attachment parts from
    // this shape, so live user bubbles render exactly like committed ones.
    content: Array.isArray(content) ? { parts: content } : content,
  };
}
