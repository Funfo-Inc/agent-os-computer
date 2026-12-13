// Which sites a saved website sign-in may be typed on — the control plane's
// half (docs/security/shared-key-approval.md, "Website sign-ins: allowed
// sites"). The agent computer checks the page against this list before
// `browser_fill_secret` types a password; this side writes the list (the
// sign-in save, the owner's Allow, Settings → Keychain) and shows it.
//
// Matching is on the exact host: lowercased, a trailing dot dropped, `www.`
// folded into the bare host, a non-default port kept. No domain or suffix
// guessing.
//
// MUST match apps/mastra-runtime/src/browser-signin-sites.ts: this writes the
// list, that reads it. The two test files share their cases.

/** At most this many allowed sites per sign-in. */
export const MAX_SIGNIN_SITES = 50;

const SCHEME_RE = /^[a-z][a-z0-9+.-]*:\/\//i;

function hostFromUrl(url: URL): string | null {
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  let hostname = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!hostname) return null;
  // A name with no dot ("Rakuten") was typed as a name, not an address.
  // `localhost` and IPv6 literals are addresses all the same.
  if (!hostname.includes(".") && hostname !== "localhost" && !hostname.startsWith("[")) return null;
  if (hostname.startsWith("www.") && hostname.slice(4).includes(".")) hostname = hostname.slice(4);
  return url.port ? `${hostname}:${url.port}` : hostname;
}

/**
 * The host to compare for a site someone typed or saved: a full address
 * (`https://www.example.com/login`) or a bare host (`example.com`). Null for
 * anything that is not a web address, such as a site saved as a name.
 */
export function signInSiteHost(value: string | null | undefined): string | null {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text || text.length > 2000) return null;
  try {
    if (SCHEME_RE.test(text)) return hostFromUrl(new URL(text));
    const url = new URL(`https://${text}`);
    // A bare value with a user part (`mailto:a@b.c`) was never a host.
    return url.username || url.password ? null : hostFromUrl(url);
  } catch {
    return null;
  }
}

/**
 * The host of the page a field is on, for the check. Only an `http:` or
 * `https:` address has one: `about:blank`, `data:`, `blob:` and `file:` pages
 * never take a saved password.
 */
export function pageSiteHost(url: string | null | undefined): string | null {
  const text = typeof url === "string" ? url.trim() : "";
  if (!/^https?:\/\//i.test(text)) return null;
  try {
    return hostFromUrl(new URL(text));
  } catch {
    return null;
  }
}

/** Normalized, deduplicated, capped. Entries that are not web addresses are dropped. */
export function normalizeSignInSites(values: readonly unknown[]): string[] {
  const out: string[] = [];
  for (const value of values) {
    const host = typeof value === "string" ? signInSiteHost(value) : null;
    if (host && !out.includes(host)) out.push(host);
    if (out.length >= MAX_SIGNIN_SITES) break;
  }
  return out;
}

/**
 * The hosts a sign-in may be typed on. `sites` is the list saved with it;
 * a sign-in saved before the list existed has none, and then the host of its
 * saved `site` is allowed, as it would have been when it was saved. A
 * sign-in with no site, or with a site that is only a name, has an empty
 * list: its first fill anywhere asks.
 */
export function allowedSignInSites(meta: {
  site: string | null;
  sites: readonly string[] | null;
}): string[] {
  if (meta.sites) return normalizeSignInSites(meta.sites);
  const host = signInSiteHost(meta.site);
  return host ? [host] : [];
}

/** The list after an owner's change: removals first, then additions at the end. */
export function changedSignInSites(
  current: readonly string[],
  change: { add?: readonly string[]; remove?: readonly string[] },
): string[] {
  const removed = new Set(normalizeSignInSites(change.remove ?? []));
  return normalizeSignInSites([...current.filter((host) => !removed.has(host)), ...(change.add ?? [])]);
}
