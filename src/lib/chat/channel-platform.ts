/**
 * Display names for channel-mirror threads (`chat_sessions.channel_platform`).
 * Falls back to capitalizing an unknown platform key so a new adapter shows
 * something sensible before the UI learns its proper name.
 */
const CHANNEL_PLATFORM_LABELS: Record<string, string> = {
  lark: "Lark",
  line: "LINE",
  imessage: "iMessage",
  discord: "Discord",
  wechat: "WeChat",
  email: "Email",
  slack: "Slack",
  teams: "Teams",
};

export function channelPlatformLabel(platform: string): string {
  return (
    CHANNEL_PLATFORM_LABELS[platform] ??
    platform.charAt(0).toUpperCase() + platform.slice(1)
  );
}
