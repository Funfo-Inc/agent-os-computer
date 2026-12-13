// Resolve a Lark app's bot identity (the name/avatar users see inside Lark).
//
// Every scan-to-create registration mints a distinct Lark Custom App per agent,
// so "which bot is this agent?" is a real question for the user — especially
// once several agents (or several members' Lark Specialists) each own an app.
// `GET /open-apis/bot/v3/info` answers it with the bot's display name, avatar
// and open_id, authenticated by the app's own tenant token (reused from
// lark-attachments, which already mints/caches those).
//
// Best-effort by design: the endpoint needs the app's bot capability enabled
// (channel apps have it — they receive DMs), but a failure here must never
// block a registration or a status poll — callers get `null` and fall back to
// showing just the app id.

import { apiBase, tenantToken } from "./lark-tenant-token.js";

export type LarkBotInfo = {
  name: string;
  avatarUrl: string | null;
  openId: string | null;
};

// Bot names/avatars change rarely; cache per app id so status polls (every few
// seconds while the UI is open) don't hammer the Lark API. Failures are cached
// too (as null) with a shorter TTL so a misconfigured app doesn't retry per poll.
const CACHE_TTL_MS = 10 * 60 * 1_000;
const FAILURE_TTL_MS = 60 * 1_000;
const botInfoCache = new Map<string, { info: LarkBotInfo | null; expiresAt: number }>();

/**
 * Fetch the bot identity for a Lark app, or `null` if the app has no bot
 * capability / the call fails. Never throws.
 */
export async function fetchLarkBotInfo(
  appId: string,
  appSecret: string,
  domainBrand: string | undefined,
): Promise<LarkBotInfo | null> {
  const cached = botInfoCache.get(appId);
  if (cached && Date.now() < cached.expiresAt) return cached.info;

  let info: LarkBotInfo | null = null;
  try {
    const base = apiBase(domainBrand);
    const token = await tenantToken(base, appId, appSecret);
    const response = await fetch(`${base}/open-apis/bot/v3/info`, {
      headers: { Authorization: `Bearer ${token}` },
      // Callers sit in latency-sensitive paths (registration completion, the
      // control plane's status poll) — a hung call must not stall them.
      signal: AbortSignal.timeout(10_000),
    });
    const json = (await response.json().catch(() => null)) as {
      code?: number;
      msg?: string;
      bot?: {
        app_name?: string;
        avatar_url?: string;
        open_id?: string;
      };
    } | null;
    if (response.ok && json?.code === 0 && json.bot?.app_name) {
      info = {
        name: json.bot.app_name,
        avatarUrl: json.bot.avatar_url || null,
        openId: json.bot.open_id || null,
      };
    } else {
      console.warn(
        `[lark-bot-info] bot info unavailable for app ${appId}: ${json?.code ?? response.status} ${json?.msg ?? ""}`,
      );
    }
  } catch (err) {
    console.warn(
      `[lark-bot-info] bot info fetch failed for app ${appId}:`,
      err instanceof Error ? err.message : err,
    );
  }

  botInfoCache.set(appId, {
    info,
    expiresAt: Date.now() + (info ? CACHE_TTL_MS : FAILURE_TTL_MS),
  });
  return info;
}
