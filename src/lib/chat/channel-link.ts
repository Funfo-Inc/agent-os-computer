type ChannelLinkInput = {
  platform: string;
  status: string;
  externalAppId: string | null;
  domain?: string | null;
};

/** Only offer chat links for identities supported by the platform's URL scheme. */
export function channelChatUrl(connection: ChannelLinkInput): string | null {
  if (connection.status !== "active") return null;
  const id = connection.externalAppId;
  if (!id) return null;
  switch (connection.platform) {
    case "lark": {
      if (!/^cli_[a-zA-Z0-9]+$/.test(id)) return null;
      // Legacy connections predate the domain field and belong to Feishu.
      if (connection.domain && !["lark", "feishu"].includes(connection.domain)) return null;
      const host = connection.domain === "lark" ? "applink.larksuite.com" : "applink.feishu.cn";
      return `https://${host}/client/bot/open?appId=${encodeURIComponent(id)}`;
    }
    case "slack":
      return /^A[A-Z0-9]+$/.test(id)
        ? `https://slack.com/app_redirect?app=${encodeURIComponent(id)}`
        : null;
    case "line":
      return /^@[a-zA-Z0-9._-]+$/.test(id)
        ? `https://line.me/R/oaMessage/${encodeURIComponent(id)}`
        : null;
    default:
      return null;
  }
}
