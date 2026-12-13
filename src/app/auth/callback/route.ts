import { NextResponse, type NextRequest } from "next/server";

import { postLoginPath } from "@/lib/auth/redirect";
import { workspaceForRootRedirect } from "@/lib/api/current-tenant";
import { isCodexAuthCallback } from "@/lib/serverless/codex-callback";
import { supabaseServer } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/**
 * Landing for two unrelated flows that share this path.
 *
 * 1. **Magic link.** Supabase appends `?code=<...>` to the redirect URL we
 *    configured in `signInWithOtp`. We swap that code for a session, which
 *    writes auth cookies through the `supabaseServer()` adapter, then 302 the
 *    user back to either the path they originally tried to visit (`?next=`) or
 *    `/app`. On error we still send the user to `/login` rather than rendering an
 *    error page — there is nothing useful to retry from this URL.
 *
 * 2. **ChatGPT (Codex) subscription consent.** OpenAI's Codex OAuth client
 *    permits exactly one redirect — `http://localhost:1455/auth/callback` —
 *    and we run no listener on it, so the consent ends on a dead
 *    ERR_CONNECTION_REFUSED page with the code sitting in the address bar. The
 *    path is ours by coincidence: a user who "fixes" the dead URL by swapping
 *    in our host arrives here, where the connect flow's paste box (Settings →
 *    Keychain) is the surface that can actually spend the code. Land them
 *    there instead of burning the code on a failed Supabase exchange and
 *    dumping them at `/login?error=…`.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const { searchParams, origin } = request.nextUrl;
  const code = searchParams.get("code");
  const nextParam = searchParams.get("next");
  const next = postLoginPath(nextParam);

  if (isCodexAuthCallback(searchParams)) {
    return codexHandoff(request);
  }

  if (!code) {
    const loginUrl = new URL("/login", origin);
    loginUrl.searchParams.set("error", "missing_code");
    return NextResponse.redirect(loginUrl);
  }

  const supabase = await supabaseServer();
  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) {
    const loginUrl = new URL("/login", origin);
    loginUrl.searchParams.set("error", error.message);
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.redirect(new URL(next, origin));
}

/**
 * Land a Codex callback on Settings → Providers, where the connect card lives.
 * Nothing here can spend the code — the card takes the pasted callback URL,
 * which the user still has one Back-press away — but this keeps the host-swap
 * instinct from ending in a spent code and a `/login?error=…` page. An
 * unauthenticated hit routes through `/login` carrying this URL as `next`, so
 * the magic-link exchange re-runs this branch with a session.
 */
async function codexHandoff(request: NextRequest): Promise<NextResponse> {
  const { origin, pathname, search } = request.nextUrl;

  const workspace = await workspaceForRootRedirect();
  if (!workspace.ok) {
    if (workspace.status === 401) {
      const loginUrl = new URL("/login", origin);
      loginUrl.searchParams.set("next", `${pathname}${search}`);
      return NextResponse.redirect(loginUrl);
    }
    // Signed in but no workspace to connect to — the shell will sort them out.
    return NextResponse.redirect(new URL("/app", origin));
  }

  return NextResponse.redirect(
    new URL(`/${encodeURIComponent(workspace.slug)}/settings/providers`, origin),
  );
}
