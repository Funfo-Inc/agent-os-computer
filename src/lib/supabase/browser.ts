"use client";

import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient, User } from "@supabase/supabase-js";

import { publicEnv } from "@/env";
import { behindFrontDoor } from "@/lib/local-edition";
import { browserDataApi } from "./browser-data-api";
import type { Database } from "./types";

let cached: SupabaseClient<Database> | null = null;

/**
 * Anon Supabase client for client components.
 *
 * Subject to RLS. Until real auth is wired this client can only see
 * publicly-readable rows (none, by design). Settings UI fetches data
 * through service-role-backed API routes instead.
 *
 * Behind the Mac app's front door it talks to the page's own address
 * (src/lib/supabase/browser-data-api.ts).
 */
export function supabaseBrowser(): SupabaseClient<Database> {
  if (cached) return cached;
  const env = publicEnv();
  const api = browserDataApi(
    env.supabaseUrl,
    behindFrontDoor() && typeof window !== "undefined" ? window.location.origin : null,
  );
  cached = createBrowserClient<Database>(
    api.url,
    env.supabaseAnonKey,
    api.cookieName ? { cookieOptions: { name: api.cookieName } } : undefined,
  );
  return cached;
}

/**
 * Read the signed-in user once to seed UI state, skipping `fn` entirely if the
 * read fails.
 *
 * supabase-js serializes auth work behind a Web Locks lock, and when a holder
 * outlives the acquire timeout another request STEALS the lock — the loser
 * rejects with `AbortError: Lock broken by another request with the 'steal'
 * option`, which supabase-js rethrows as `Lock "lock:sb-<ref>-auth-token" was
 * released because another request stole it`. Two tabs, or a page that mounts
 * several auth-reading components at once, hit it routinely.
 *
 * That race is harmless — every caller pairs this seed read with an
 * `onAuthStateChange` subscription, which is the authoritative source and fires
 * regardless — but written as a bare `void getUser().then(…)` the rejection had
 * nowhere to land and reached Sentry as an unhandled rejection. Skipping `fn`
 * rather than passing `null` matters too: a caller that renders the user's name
 * would otherwise blank it out on a lost race.
 */
export function withBrowserAuthUser(fn: (user: User | null) => void): void {
  void supabaseBrowser()
    .auth.getUser()
    // Scoped to the read alone: a throw from `fn` is a real bug and should still
    // reach Sentry, so it must not land in this catch.
    .catch(() => null)
    .then((result) => {
      if (result) fn(result.data.user ?? null);
    });
}
