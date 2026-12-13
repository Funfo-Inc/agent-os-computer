// The per-agent secret names of an agent's Lark channel app. A leaf module so
// the lark-cli auth tool can read them without importing channels.ts, which
// reaches back into the tool registry (an import cycle).

export function larkSecretKeys(agentSlug: string): {
  appId: string;
  appSecret: string;
  domain: string;
} {
  const suffix = agentSlug.toUpperCase().replace(/[^A-Z0-9]+/g, "_");
  return {
    appId: `LARK_APP_ID__${suffix}`,
    appSecret: `LARK_APP_SECRET__${suffix}`,
    domain: `LARK_DOMAIN__${suffix}`,
  };
}

/**
 * The agent's own Lark channel bot (its scan-to-create app), when it has one —
 * the same per-agent secrets the channel adapter reads (channels.ts). The
 * legacy un-suffixed global slot is deliberately NOT used: binding lark-cli
 * to a shared app would hand this agent another agent's bot.
 */
export function channelLarkApp(
  slug: string | null,
  env: NodeJS.ProcessEnv = process.env,
): { appId: string; appSecret: string; brand: "lark" | "feishu" } | null {
  if (!slug) return null;
  const keys = larkSecretKeys(slug);
  const appId = env[keys.appId]?.trim();
  const appSecret = env[keys.appSecret]?.trim();
  if (!appId || !appSecret) return null;
  // Unset means Feishu, as everywhere else the domain key is read (lark-tenant-token.ts apiBase).
  return { appId, appSecret, brand: env[keys.domain] === "lark" ? "lark" : "feishu" };
}
