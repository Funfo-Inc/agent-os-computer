import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/types";

/**
 * Display info for a Drive object's owner, used to badge another member's
 * files when the workspace owner browses the whole tenant. Mirrors the
 * name-resolution order used by the folder-share dialog (`username` →
 * `full_name` → `name`, then email as the fallback label client-side).
 */
export type DriveMemberLabel = { name: string | null; email: string | null };

type AdminClient = SupabaseClient<Database>;

/**
 * Resolve `{ name, email }` for each distinct user id via the Supabase admin
 * API. Unknown / unresolvable ids map to `{ name: null, email: null }` so the
 * caller can still render a generic badge.
 */
export async function resolveMemberLabels(
  admin: AdminClient,
  userIds: Array<string | null | undefined>,
): Promise<Record<string, DriveMemberLabel>> {
  const ids = [
    ...new Set(
      userIds.filter(
        (id): id is string => typeof id === "string" && id.length > 0,
      ),
    ),
  ];
  const out: Record<string, DriveMemberLabel> = {};
  await Promise.all(
    ids.map(async (id) => {
      const { data, error } = await admin.auth.admin.getUserById(id);
      if (error || !data?.user) {
        out[id] = { name: null, email: null };
        return;
      }
      const u = data.user;
      const meta = (u.user_metadata ?? {}) as Record<string, unknown>;
      out[id] = {
        name:
          (typeof meta.username === "string" ? meta.username : null) ??
          (typeof meta.full_name === "string" ? meta.full_name : null) ??
          (typeof meta.name === "string" ? meta.name : null) ??
          null,
        email: u.email ?? null,
      };
    }),
  );
  return out;
}
