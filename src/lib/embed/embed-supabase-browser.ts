"use client";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { publicEnv } from "@/env";
import type { Database } from "@/lib/supabase/types";

/**
 * Isolated, in-memory-only Supabase client for the agent embed.
 *
 * The embed is served from the SAME origin as the Agent OS app, so it must NOT use
 * `supabaseBrowser()`: that one is the `@supabase/ssr` client, which persists the
 * session to cookies/localStorage under the origin's shared default key. Calling
 * `setSession()` on it with the embedded chain member's bearer would overwrite
 * the REAL signed-in user's session on this origin — an operator browsing the
 * app in another tab silently becomes the chain member (and vice-versa).
 *
 * This client keeps the bearer session purely in memory: `persistSession: false`
 * means nothing is written to cookies/localStorage, while `autoRefreshToken`
 * still refreshes in memory (and fires `onAuthStateChange`) so long-lived embeds
 * keep working. Create one per embed mount — it's intentionally NOT a shared
 * singleton.
 */
export function createEmbedSupabaseClient(): SupabaseClient<Database> {
  const env = publicEnv();
  return createClient<Database>(env.supabaseUrl, env.supabaseAnonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: true,
      detectSessionInUrl: false,
    },
  });
}
