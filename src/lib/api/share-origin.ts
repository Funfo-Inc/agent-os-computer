/**
 * The share domain (docs/public-file-sharing.md#the-share-domain): free shares
 * from a Mac are served from an address of their own (`PUBLIC_SHARE_ORIGIN`,
 * such as https://files.agent-os.link), never from the app's. Anyone can make
 * a free account, so a file there may be phishing or malware; if a browser's
 * blocklist flags it, only the share domain is flagged, not the app people
 * sign in to. Members' snapshots stay on the app's own address.
 *
 * Unset (development, previews, the Mac edition), one address serves both.
 *
 * No imports on purpose: `next.config.ts` reads this module.
 */

export type PublicFileKind = "member" | "account";

/** An https origin (or http on this computer), nothing after it; else null. */
export function parseOrigin(value: string | null | undefined): string | null {
  const raw = value?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    const local = url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1");
    if (url.protocol !== "https:" && !local) return null;
    if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function accountShareOrigin(): string | null {
  return parseOrigin(process.env.PUBLIC_SHARE_ORIGIN);
}

/**
 * Whether a request that came in on `host` may serve a share of this kind:
 * with a share domain, free shares only there and members' only elsewhere.
 */
export function servesPublicFileKind(
  kind: PublicFileKind,
  host: string | null,
  shareOrigin: string | null = accountShareOrigin(),
): boolean {
  if (!shareOrigin) return true;
  const onShareHost = (host ?? "").trim().toLowerCase() === new URL(shareOrigin).host;
  return onShareHost === (kind === "account");
}

/** The page of a free share, as the Mac shows it. Null without a share domain: the Mac then uses its cloud's address. */
export function accountShareUrl(publicId: string, shareOrigin: string | null = accountShareOrigin()): string | null {
  return shareOrigin ? `${shareOrigin}/p/files/${encodeURIComponent(publicId)}` : null;
}

/**
 * What the share domain answers, as a lookahead for `next.config.ts`'s
 * redirect: the share page, its bytes and Report, and what the page itself
 * loads. Every other address there goes to the app.
 */
export const SHARE_HOST_PATHS = "p/files/|api/public/files/|_next/|images/|favicon\\.ico|icon|apple-icon|robots\\.txt";
