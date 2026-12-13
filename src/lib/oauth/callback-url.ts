/**
 * Where third-party OAuth providers (freee, Google, GitHub, MCP servers) send a
 * person back after consent. Each provider only accepts callback URLs registered
 * with it, so production pins every callback to one host (`OAUTH_CALLBACK_ORIGIN`
 * = https://www.agent-os.sh) no matter which host the flow started on — people
 * may still arrive through the old deployment alias, and agent
 * computers created before the move call the control plane there.
 *
 * Callbacks work from another host because none of them reads a cookie — the
 * signed or single-use `state` identifies the flow — and the popup reports back
 * with `postMessage(…, "*")`, which the opener accepts from any origin.
 */

import { serverEnv } from "@/env";

/**
 * Pure precedence: `OAUTH_CALLBACK_ORIGIN`, then the caller's own origin (MCP
 * passes the request's), then `APP_URL`. Trailing slashes are dropped.
 *
 * The caller's origin is skipped when it is the address the server listens on
 * and not one a browser can come back to (`0.0.0.0`, `[::]`). The Mac app's
 * web server is started on every interface inside its VM and reads its own
 * requests that way, so until 2026-11-24 a sign-in started there was sent back
 * to `http://0.0.0.0:3110/…`: Zapier refused it, and the others accepted an
 * address no browser should be sent to. `APP_URL` is the app's real address.
 */
export function resolveOAuthCallbackUrl(
  path: string,
  origins: { configured: string | null | undefined; fallback?: string | null; appUrl: string | null | undefined },
): string {
  const fallback = isListenAddress(origins.fallback) ? null : origins.fallback;
  const origin = origins.configured || fallback || origins.appUrl || origins.fallback || "";
  return `${origin.replace(/\/+$/, "")}${path}`;
}

/** `http://0.0.0.0:3110`: where a server listens, never where a browser goes. */
function isListenAddress(origin: string | null | undefined): boolean {
  if (!origin) return false;
  try {
    const host = new URL(origin).hostname;
    return host === "0.0.0.0" || host === "[::]" || host === "::";
  } catch {
    return false;
  }
}

export function oauthCallbackUrl(path: string, fallbackOrigin?: string | null): string {
  const env = serverEnv();
  return resolveOAuthCallbackUrl(path, {
    configured: env.oauthCallbackOrigin,
    fallback: fallbackOrigin,
    appUrl: env.appUrl,
  });
}
