import "server-only";

import { cookies } from "next/headers";

import {
  createClient,
  type SupabaseClient,
} from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";

import { publicEnv, serverEnv } from "@/env";
import type { Database } from "./types";

/**
 * Two server-side Supabase clients with very different blast radii.
 *
 * - `supabaseAdmin()` uses the service-role key. It bypasses RLS. Only use it
 *   from control-plane code that has already authorized the caller (background
 *   workers, cron, tightly-scoped admin route handlers). NEVER reach for it
 *   from a route that exists to serve user data.
 *
 * - `supabaseServer()` uses the anon key plus the user's session cookie. It
 *   runs as the user, so RLS policies apply. This is the default for any
 *   route handler / server component / server action that returns or mutates
 *   user-scoped data.
 *
 * The "server-only" guard prevents both from ever bundling into a client
 * component.
 */

let cachedAdmin: SupabaseClient<Database> | null = null;

export function supabaseAdmin(): SupabaseClient<Database> {
  if (cachedAdmin) return cachedAdmin;
  const env = serverEnv();
  cachedAdmin = createClient<Database>(env.supabaseUrl, env.supabaseServiceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
    global: {
      headers: { "X-Client-Info": "agent-os/control-plane" },
    },
  });
  return cachedAdmin;
}

/**
 * Cookie-bound, RLS-on Supabase client. Build a fresh one per request — the
 * cookies API is request-scoped, so caching across requests would leak
 * sessions between users.
 *
 * Token refreshes write the refreshed cookies back through `setAll`. In
 * Server Components and route handlers Next.js may forbid mutating cookies
 * after streaming starts; we swallow the resulting error rather than
 * crashing — the proxy layer at src/proxy.ts is the canonical place where
 * refreshed cookies actually persist.
 */
export async function supabaseServer(): Promise<SupabaseClient<Database>> {
  const env = publicEnv();
  const cookieStore = await cookies();

  return createServerClient<Database>(env.supabaseUrl, env.supabaseAnonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(toSet) {
        try {
          for (const { name, value, options } of toSet) {
            cookieStore.set(name, value, options);
          }
        } catch {
          // Called from a Server Component where Next refuses to mutate
          // cookies. The proxy refresh path will pick up the new tokens on
          // the next request.
        }
      },
    },
  });
}

/**
 * Anon-key, RLS-on client bound to an `Authorization: Bearer <jwt>` access
 * token instead of the session cookie — the cookie-free team embed's
 * equivalent of `supabaseServer()`. Every PostgREST request rides the token,
 * so RLS policies apply exactly as they do for a cookie session. Validate the
 * token first (`client.auth.getUser(token)`); the client never refreshes or
 * persists it.
 */
export function supabaseServerWithToken(accessToken: string): SupabaseClient<Database> {
  const env = publicEnv();
  return createClient<Database>(env.supabaseUrl, env.supabaseAnonKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
    global: {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  });
}

/** Use the same viewer identity as currentTenant, including a cookie-free embed. */
export async function supabaseRequestViewer(request: Request): Promise<SupabaseClient<Database>> {
  const bearer = request.headers.get("authorization")?.trim().match(/^Bearer\s+(.+)$/i)?.[1];
  return bearer ? supabaseServerWithToken(bearer) : supabaseServer();
}
