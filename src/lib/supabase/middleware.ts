import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import { publicEnv } from "@/env";

/**
 * Per-request session refresher used by src/proxy.ts.
 *
 * The dance is exactly what `@supabase/ssr` documents: build a Supabase
 * client whose `cookies` adapter mirrors writes onto an outgoing
 * `NextResponse`, then call `getUser()` to nudge any expiring tokens to
 * refresh. Refreshed cookies ride out on the response we return.
 *
 * Returns the response (with refreshed cookies attached) and the resolved
 * user, so the proxy can decide whether to gate the request without
 * re-reading the session.
 */
export async function updateSession(request: NextRequest): Promise<{
  response: NextResponse;
  user: { id: string; email: string | null; app_metadata: Record<string, unknown> } | null;
}> {
  let response = NextResponse.next({ request });
  const env = publicEnv();

  const supabase = createServerClient(env.supabaseUrl, env.supabaseAnonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(toSet) {
        for (const { name, value } of toSet) {
          request.cookies.set(name, value);
        }
        response = NextResponse.next({ request });
        for (const { name, value, options } of toSet) {
          response.cookies.set(name, value, options);
        }
      },
    },
  });

  const {
    data: { user },
  } = await supabase.auth.getUser();

  return {
    response,
    user: user ? { id: user.id, email: user.email ?? null, app_metadata: user.app_metadata } : null,
  };
}


/** A cookie the refresh produced, ready to be written onto any response. */
export type RefreshedCookie = { name: string; value: string; options: CookieOptions };

/**
 * Refresh the session for a request that is about to be REWRITTEN rather than
 * passed through — the `/api/w/<slug>/*` branch of src/proxy.ts.
 *
 * `updateSession` above bakes its result into a `NextResponse.next()`, which
 * that branch can't use: it must return a rewrite. So this variant does the
 * same `getUser()` nudge and hands the refreshed cookies back to the caller,
 * having already written them onto `request.cookies` — which is backed by the
 * request's `cookie` header, so the rewritten route handler reads the fresh
 * token instead of the expired one it would otherwise reject.
 *
 * Returns an empty list when nothing needed refreshing, so the caller can
 * skip touching the response in the common case.
 */
export async function refreshSessionForRewrite(
  request: NextRequest,
): Promise<RefreshedCookie[]> {
  const env = publicEnv();
  const refreshed: RefreshedCookie[] = [];

  const supabase = createServerClient(env.supabaseUrl, env.supabaseAnonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(toSet) {
        for (const { name, value } of toSet) {
          request.cookies.set(name, value);
        }
        refreshed.push(...toSet);
      },
    },
  });

  // Same nudge as `updateSession`: getUser() validates against the auth server
  // and rotates an expiring token as a side effect. A failure here is not
  // fatal — the route handler still runs and answers 401 on its own terms.
  try {
    await supabase.auth.getUser();
  } catch {
    // Network hiccup reaching the auth server; leave the cookies untouched.
  }
  return refreshed;
}
