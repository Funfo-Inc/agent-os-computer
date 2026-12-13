import "server-only";

/**
 * Resolves the OAuth client credentials for catalog entries that use a
 * Agent OS-registered "platform" OAuth app (servers without Dynamic Client
 * Registration — e.g. freee). The client_id/secret live in env, NOT in the
 * shipped catalog, and are only ever read server-side; they are injected into
 * the OAuth flow as the pre-registered client so the tenant just does the
 * sign-in (one-click) without registering their own app.
 *
 * Env convention (per catalog `platformClient` key, uppercased):
 *   MCP_PLATFORM_<KEY>_CLIENT_ID
 *   MCP_PLATFORM_<KEY>_CLIENT_SECRET   (optional — omit for public clients)
 *
 * e.g. freee → MCP_PLATFORM_FREEE_CLIENT_ID / MCP_PLATFORM_FREEE_CLIENT_SECRET.
 */

export type PlatformClient = {
  clientId: string;
  /** Undefined for public clients (no secret). */
  clientSecret?: string;
};

function envKey(platformClient: string, suffix: "CLIENT_ID" | "CLIENT_SECRET"): string {
  return `MCP_PLATFORM_${platformClient.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}_${suffix}`;
}

/**
 * Returns the configured platform client for a `platformClient` key, or null
 * when its client_id env var is unset (so the catalog entry can degrade to
 * bring-your-own-client in the UI).
 */
export function resolvePlatformClient(platformClient: string): PlatformClient | null {
  const clientId = process.env[envKey(platformClient, "CLIENT_ID")]?.trim();
  if (!clientId) return null;
  const clientSecret = process.env[envKey(platformClient, "CLIENT_SECRET")]?.trim();
  return { clientId, clientSecret: clientSecret || undefined };
}

/** Whether a platform OAuth app is configured for this key (client_id present). */
export function platformClientConfigured(platformClient: string): boolean {
  return Boolean(process.env[envKey(platformClient, "CLIENT_ID")]?.trim());
}
