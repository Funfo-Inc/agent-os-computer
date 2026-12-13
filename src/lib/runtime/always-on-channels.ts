/**
 * Channels whose listener or call handling needs an awake agent computer.
 * Connecting one pins the computer always-on; auto-sleep is restored only
 * after the last connection across this entire set is gone. Power settings
 * use this same set to explain the impact of overriding the pin.
 */
export const ALWAYS_ON_PLATFORMS = ["lark", "voice", "discord", "wechat"] as const;
export type AlwaysOnPlatform = (typeof ALWAYS_ON_PLATFORMS)[number];

export function isAlwaysOnPlatform(platform: string): platform is AlwaysOnPlatform {
  return (ALWAYS_ON_PLATFORMS as readonly string[]).includes(platform);
}

export type SleepChannelImpact = {
  agents: Array<{
    slug: string;
    name: string;
    channels: Array<{ platform: AlwaysOnPlatform; status: string }>;
  }>;
  privateAgentCount: number;
};

export function affectedAgentCount(impact: SleepChannelImpact): number {
  return impact.agents.length + impact.privateAgentCount;
}
