import "server-only";

import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * Persist an agent's profile HTML (docs/plans/agent-profile-html.md) on the
 * Supabase `agents` row. `profile_html` is a control-plane-only column (like
 * `kind` / ownership) — the runtime editor store never carries it, so every
 * write path stamps it here after the runtime save. Callers must validate the
 * value first (`validateProfileHtml` — 64 KB cap); `null` clears the profile.
 *
 * Same row-existence dance as `/api/runtime/agents/stamp-ownership`: a freshly
 * created agent has NO mirror row until the next `/api/agents` read mirrors
 * it, so we UPDATE when the row exists and INSERT a minimal placeholder row
 * otherwise — the next mirror fills the config columns and, because the
 * mirror never writes `profile_html`, leaves the profile intact.
 */
export async function stampAgentProfileHtml(
  tenantId: string,
  slug: string,
  profileHtml: string | null,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const admin = supabaseAdmin();
  const patch = { profile_html: profileHtml };

  const { data: updated, error: updateError } = await admin
    .from("agents")
    .update(patch)
    .eq("tenant_id", tenantId)
    .eq("slug", slug)
    .select("id");
  if (updateError) return { ok: false, error: updateError.message };
  if (updated && updated.length > 0) return { ok: true };

  // No mirror row and nothing to store — clearing a profile that was never
  // stamped is a no-op, not a reason to create a placeholder row.
  if (profileHtml === null) return { ok: true };

  const { error: insertError } = await admin
    .from("agents")
    .insert({ tenant_id: tenantId, slug, name: slug, instructions: "", ...patch });
  if (insertError) {
    // A concurrent mirror may have created the row between our update and
    // insert (unique violation on tenant_id,slug) — re-apply the update.
    if (insertError.code === "23505") {
      const { error: retryError } = await admin
        .from("agents")
        .update(patch)
        .eq("tenant_id", tenantId)
        .eq("slug", slug);
      if (retryError) return { ok: false, error: retryError.message };
      return { ok: true };
    }
    return { ok: false, error: insertError.message };
  }
  return { ok: true };
}
