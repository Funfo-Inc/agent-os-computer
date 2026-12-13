// What a stored Lark connection means for the next action. Shared by the channels
// API and the cards that offer Connect or Reconnect, so they can't disagree.
//
// Every Lark scan mints a NEW app, and a new app is a different bot to the people
// who chat with it. So when an agent already has a bot, the way back from an error
// is to reconnect that bot on its stored credentials. Replacing it stays possible,
// but only on purpose: Disconnect (status `disabled`), then Connect.

type LarkConnectionState = {
  status?: string | null;
  externalAppId?: string | null;
};

/** An errored connection whose bot still exists: offer Reconnect, not Connect. */
export function larkCanReconnect({ status, externalAppId }: LarkConnectionState): boolean {
  return status === "error" && Boolean(externalAppId);
}

/** Connecting this agent would replace a bot it already has, so reconnect instead. */
export function larkHasCurrentBot({ status, externalAppId }: LarkConnectionState): boolean {
  return Boolean(externalAppId) && (status === "active" || status === "error");
}

/** Stored metadata for a healthy connection: `lastError` must not outlive the failure. */
export function larkMetadataWithoutError(metadata: unknown): Record<string, unknown> {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return {};
  const healthy = { ...(metadata as Record<string, unknown>) };
  delete healthy.lastError;
  return healthy;
}
