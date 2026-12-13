import { NextResponse, type NextRequest } from "next/server";

import { WORKSPACE_SLUG_HEADER } from "@/lib/api/workspace-scope";
import { hasCurrentLegalAgreement, legalAgreementPath } from "@/lib/auth/legal-agreement";
import { isLocalEdition } from "@/lib/local-edition";
import { publicPageCacheControl, responseCarriesCookie } from "@/lib/public-page-cache";
import { refreshSessionForRewrite, updateSession } from "@/lib/supabase/middleware";

/**
 * App-wide proxy (Next.js 16 renamed `middleware` -> `proxy`).
 *
 * Three jobs, in this order:
 *
 * 1. Rewrite workspace-scoped API calls: `/api/w/<slug>/<rest>` becomes
 *    `/api/<rest>` with the slug carried in a request header that
 *    `currentTenant()` resolves (and `requireTenantMember` cross-checks for
 *    admin paths). This replaced an HTTP self-proxy route handler that made
 *    every workspace API call cost two full requests — and two lambda
 *    invocations on Vercel. The inner route handler still does its own auth;
 *    what this branch adds is a session refresh for MUTATIONS — see
 *    `rewriteWorkspaceApi`.
 *
 * 2. Refresh the Supabase session cookies on every page request. Without
 *    this, short-lived JWTs expire mid-session and route handlers see
 *    logged-out users even though the browser still has refresh tokens.
 *
 * 3. Gate the application shell behind a session. Public surfaces are the
 *    landing page (`/` — available with or without a session), the Privacy
 *    Policy and Terms of Service (`/privacy`, `/terms`), the auth flow (`/login`, `/auth/**`), the embeddable serverless Web-channel
 *    widget (`/embed/**`, served anonymously inside a customer's iframe), agent
 *    file links (`/app/files/**`, which gate themselves because one may be
 *    public), and Next's own asset paths; everything else redirects to
 *    `/login?next=<original>` when there is no user.
 *
 * The matcher otherwise excludes `/api/**` so route handlers run on Node and
 * read the session via `supabaseServer()` themselves — running auth gating
 * inside proxy for APIs would force them onto the Edge runtime and double
 * the work.
 */

// `/app/files/<id>` is an agent file link (docs/channels/file-links.md): it
// may be public, so the page gates itself (members-only links send a
// signed-out visitor to /login?next=… from there).
const PUBLIC_PREFIXES = ["/login", "/auth", "/embed", "/p", "/app/files", "/app/tiktok/posts"];

// Exact paths only. "/app" enters the authenticated workspace. The legal pages
// are linked from the homepage and the sign-in page and must be readable
// signed out: Google's OAuth review and Meta's data-deletion URL point at them
// (docs/legal-pages.md).
const PUBLIC_PATHS = new Set(["/", "/privacy", "/terms"]);

// A published page (`/p/<publicId>` — docs/public-pages.md) renders the same
// bytes for every viewer, so let the CDN hold it briefly: crawler and burst
// traffic on a public link is absorbed at the edge instead of hitting the
// tenant's runtime per view. Scoped to the page path exactly — the assets
// route under it manages its own caching (ETag + revalidation).
const PUBLIC_PAGE_PATH = /^\/p\/[^/]+$/;

function isPublic(pathname: string): boolean {
  if (PUBLIC_PATHS.has(pathname)) return true;
  return PUBLIC_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

// Framing origins are resolved per workspace slug from the DB — the page itself
// can't set a response header, so the proxy locks `frame-ancestors` here for
// `/embed/team/<slug>`. We call the security-definer `embed_frame_ancestors` RPC
// via a plain anon-key fetch (edge-safe; no service key in middleware) and cache
// the result briefly so an embed's steady framing doesn't hit the DB per load.
const FRAME_ANCESTORS_TTL_MS = 60_000;
const frameAncestorsCache = new Map<string, { origins: string[]; expires: number }>();

async function frameAncestorsForSlug(slug: string): Promise<string[]> {
  const now = Date.now();
  const cached = frameAncestorsCache.get(slug);
  if (cached && cached.expires > now) return cached.origins;

  let origins: string[] = [];
  try {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (url && key) {
      const res = await fetch(`${url}/rest/v1/rpc/embed_frame_ancestors`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: key,
          Authorization: `Bearer ${key}`,
        },
        body: JSON.stringify({ p_slug: slug }),
      });
      if (res.ok) {
        const data: unknown = await res.json();
        if (Array.isArray(data)) {
          origins = data.filter((o): o is string => typeof o === "string");
        }
      }
    }
  } catch {
    origins = [];
  }

  frameAncestorsCache.set(slug, { origins, expires: now + FRAME_ANCESTORS_TTL_MS });
  return origins;
}

async function embedTeamFrameAncestors(pathname: string): Promise<string | null> {
  const m = pathname.match(/^\/embed\/team\/([^/]+)/);
  if (!m) return null;
  const slug = decodeURIComponent(m[1]!);

  const extra: string[] = [];
  // Dev: frame localhost with zero config (e.g. an inline preview from the app).
  if (process.env.NODE_ENV !== "production") {
    extra.push("http://localhost:3000", "http://127.0.0.1:3000");
  }
  const origins = [...new Set([...(await frameAncestorsForSlug(slug)), ...extra])];
  return `frame-ancestors ${origins.length ? origins.join(" ") : "'none'"}`;
}

/**
 * Reads never refresh; mutations always do.
 *
 * A single-page session can go hours without a page navigation, and page
 * navigation is the only thing that used to reach `updateSession` — the
 * canonical place refreshed cookies persist (see supabase/server.ts). So a
 * long-lived tab's access token expires, and the next workspace API call is
 * answered `401 {"error":"unauthenticated"}` by `currentTenant()`.
 *
 * The refresh costs one round trip to the auth server, which is why it is not
 * unconditional: the feed and the shell poll GETs every few seconds and would
 * pay it on every tick, while a failed GET is invisible (React Query keeps the
 * last data on screen). A failed mutation is the opposite — it is the user's
 * action, it surfaces as an error, and it is rare enough that the round trip
 * doesn't register. Refreshing here also serializes it: the handler downstream
 * then reads a fresh token instead of racing its siblings for the one-use
 * refresh token, which is how concurrent callers ended up 401ing.
 */
const REFRESHLESS_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

async function rewriteWorkspaceApi(request: NextRequest): Promise<NextResponse> {
  // /api/w/<slug>/<rest...>
  const segments = request.nextUrl.pathname.split("/").filter(Boolean);
  const slug = segments[2] ? decodeURIComponent(segments[2]) : "";
  const rest = segments.slice(3);
  if (!slug || rest.length === 0) {
    return NextResponse.json(
      { error: "workspace API path must be /api/w/<workspace>/<route>" },
      { status: 404, headers: { "Cache-Control": "no-store" } },
    );
  }
  // Before the header snapshot below: the refresh writes fresh tokens onto
  // `request.cookies`, which is backed by the `cookie` header the rewrite
  // forwards.
  const refreshed = REFRESHLESS_METHODS.has(request.method)
    ? []
    : await refreshSessionForRewrite(request);

  const target = request.nextUrl.clone();
  target.pathname = `/api/${rest.join("/")}`;
  const headers = new Headers(request.headers);
  headers.set(WORKSPACE_SLUG_HEADER, slug);
  const response = NextResponse.rewrite(target, { request: { headers } });
  // And onto the browser, so the next call starts from the rotated token
  // rather than repeating the refresh.
  for (const { name, value, options } of refreshed) {
    response.cookies.set(name, value, options);
  }
  return response;
}

export async function proxy(request: NextRequest): Promise<NextResponse> {
  if (request.nextUrl.pathname.startsWith("/api/w/")) {
    return await rewriteWorkspaceApi(request);
  }

  const { response, user } = await updateSession(request);
  const { pathname, search } = request.nextUrl;

  // Existing sessions and invitation/magic-link sign-ins use the same page
  // gate. Public pages stay readable; /auth/agreement verifies its own session.
  // The local edition (the Mac app) has no gate: its one owner is signed in
  // without an account, so "Sign out" would land straight back here, and the
  // app's own license and the published terms already apply to it.
  if (user && !isLocalEdition() && !isPublic(pathname) && !hasCurrentLegalAgreement(user)) {
    const agreementUrl = new URL(legalAgreementPath(`${pathname}${search}`), request.url);
    const agreementResponse = NextResponse.redirect(agreementUrl);
    for (const cookie of response.cookies.getAll()) agreementResponse.cookies.set(cookie);
    return agreementResponse;
  }

  if (user || isPublic(pathname)) {
    const csp = await embedTeamFrameAncestors(pathname);
    if (csp) response.headers.set("Content-Security-Policy", csp);
    if (PUBLIC_PAGE_PATH.test(pathname)) {
      // Shared for a minute, unless this response renews someone's session.
      response.headers.set("Cache-Control", publicPageCacheControl(responseCarriesCookie(response)));
    }
    return response;
  }

  const loginUrl = request.nextUrl.clone();
  loginUrl.pathname = "/login";
  loginUrl.search = "";
  if (pathname !== "/") {
    loginUrl.searchParams.set("next", `${pathname}${search}`);
  }
  return NextResponse.redirect(loginUrl);
}

export const config = {
  matcher: [
    /*
     * Run on every page surface, but skip:
     *  - /api/**            (route handlers do their own auth check)
     *  - _next assets       (build output)
     *  - common static       (favicon, robots, sitemap, *.svg|png|...)
     */
    "/((?!api|_next/static|_next/image|favicon\\.ico|robots\\.txt|sitemap\\.xml|.*\\.(?:png|jpg|jpeg|gif|svg|webp|ico)$).*)",
    /*
     * Workspace-scoped API rewrite: /api/w/<slug>/* -> /api/* + slug header.
     * Only this API subtree runs through the proxy; see rewriteWorkspaceApi.
     */
    "/api/w/:path*",
  ],
};
