// A Lark bot's tenant access token, minted through the classic open-apis
// endpoint and cached per app id. A leaf module: the channel adapters
// (lark-attachments.ts and friends) and the agent shell's lark-cli token
// (lark-bot-token.ts) share one cache, so a bot is minted once per ~2 h however
// many places use it.

// Tenant tokens are valid ~2h; cache per app id with a 5-minute safety margin.
const tenantTokenCache = new Map<string, { token: string; expiresAt: number }>();

export function apiBase(domainBrand: string | undefined): string {
  return domainBrand === "lark"
    ? "https://open.larksuite.com"
    : "https://open.feishu.cn";
}

export async function tenantToken(
  base: string,
  appId: string,
  appSecret: string,
): Promise<string> {
  return (await freshTenantToken(base, appId, appSecret)).token;
}

/**
 * The cached token with its expiry (epoch ms, already 5 minutes early), minted
 * again when less than `minRemainingMs` is left. Lark hands out a new token
 * once the current one has under 30 minutes to live, so asking for up to 25
 * minutes of headroom gets a fresh token rather than the same one back.
 */
export async function freshTenantToken(
  base: string,
  appId: string,
  appSecret: string,
  minRemainingMs = 0,
): Promise<{ token: string; expiresAt: number }> {
  const cached = tenantTokenCache.get(appId);
  if (cached && Date.now() + minRemainingMs < cached.expiresAt) return cached;
  const response = await fetch(
    `${base}/open-apis/auth/v3/tenant_access_token/internal`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ app_id: appId, app_secret: appSecret }),
    },
  );
  const json = (await response.json().catch(() => null)) as {
    code?: number;
    msg?: string;
    tenant_access_token?: string;
    expire?: number;
  } | null;
  if (!response.ok || !json || json.code !== 0 || !json.tenant_access_token) {
    throw new Error(
      `tenant_access_token failed (HTTP ${response.status}): ${json?.code ?? "?"} ${json?.msg ?? ""}`,
    );
  }
  const entry = {
    token: json.tenant_access_token,
    expiresAt: Date.now() + Math.max(60, (json.expire ?? 7200) - 300) * 1_000,
  };
  tenantTokenCache.set(appId, entry);
  return entry;
}

export function resetTenantTokenCacheForTests(): void {
  tenantTokenCache.clear();
}
