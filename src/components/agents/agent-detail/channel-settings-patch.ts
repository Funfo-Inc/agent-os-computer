import type { ChannelConnection } from "./use-agent-channels";

/** The settings a connected LINE / iMessage / Slack card changes in place. */
export type ChannelSettingsPatch = Partial<
  Pick<ChannelConnection, "dmPolicy" | "visitorCommands" | "groups" | "channelMessages">
>;

/**
 * The cached channel listing with one platform's saved settings written in.
 *
 * A connected card keeps its own copy of these settings while it is open, and
 * starts from the cached listing each time its dialog opens. Without this the
 * listing kept the value from before the save, so closing and reopening the
 * dialog showed the old choice and a saved setting looked unsaved.
 */
export function withChannelSettings<T extends { channels: ChannelConnection[] }>(
  listing: T | undefined,
  platform: string,
  patch: ChannelSettingsPatch,
): T | undefined {
  if (!listing) return listing;
  if (!listing.channels.some((conn) => conn.platform === platform)) return listing;
  return {
    ...listing,
    channels: listing.channels.map((conn) => (conn.platform === platform ? { ...conn, ...patch } : conn)),
  };
}
