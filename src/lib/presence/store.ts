import "server-only";

import { supabaseAdmin } from "@/lib/supabase/server";

import { parseMemberPresenceSnapshot } from "./snapshot";

/** Foreign-key violation: the membership was deleted while the beat was in flight. */
const FOREIGN_KEY_VIOLATION = "23503";

/**
 * Record one heartbeat. Returns false when the caller is no longer an eligible
 * member — the SQL re-checks membership inside the write, so a removal that
 * lands between the route's guard and this call can't leave a row behind.
 */
export async function touchMemberPresence(tenantId: string, userId: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin().rpc("member_presence_touch", {
    p_tenant: tenantId,
    p_user: userId,
  });
  if (error) {
    if (error.code === FOREIGN_KEY_VIOLATION) return false;
    throw new Error(`member_presence_touch failed: ${error.message}`);
  }
  return data === true;
}

/**
 * Every current eligible member's online/offline state, computed in Postgres
 * against the database clock. Returned whole (one jsonb value) — never a
 * silently truncated page of the roster.
 */
export async function memberPresenceSnapshot(
  tenantId: string,
): Promise<Array<{ userId: string; online: boolean }>> {
  const { data, error } = await supabaseAdmin().rpc("member_presence_snapshot", {
    p_tenant: tenantId,
  });
  if (error) throw new Error(`member_presence_snapshot failed: ${error.message}`);
  // An empty roster is `[]`; anything else that isn't an array is a failure,
  // not "nobody is online".
  if (!Array.isArray(data)) throw new Error("member_presence_snapshot returned a non-array");
  const snapshot = parseMemberPresenceSnapshot({
    enabled: true,
    members: data.map((row) => {
      const r = row as { user_id?: unknown; online?: unknown } | null;
      return { userId: r?.user_id, online: r?.online };
    }),
  });
  return snapshot.enabled ? snapshot.members : [];
}
