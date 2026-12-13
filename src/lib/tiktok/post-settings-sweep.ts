import "server-only";

import { supabaseAdmin } from "@/lib/supabase/server";

/** How long choices saved on a posting screen wait for their approval. */
export const TIKTOK_POST_SETTINGS_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * Delete what people chose on a TikTok posting screen for approvals that were
 * never approved (docs/data-deletion.md, "TikTok"). Choices that are used are
 * deleted as the tool reads them; these are the ones nobody came back for.
 * Run by the data-deletion cron. Returns how many rows went.
 */
export async function sweepTiktokPostSettings(now = Date.now()): Promise<number> {
  const { data, error } = await supabaseAdmin()
    .from("tiktok_post_settings")
    .delete()
    .lt("created_at", new Date(now - TIKTOK_POST_SETTINGS_MAX_AGE_MS).toISOString())
    .select("id");
  if (error) throw new Error(`tiktok post settings sweep failed: ${error.message}`);
  const { data: forms, error: formError } = await supabaseAdmin().from("tiktok_post_forms").delete()
    .lt("created_at", new Date(now - TIKTOK_POST_SETTINGS_MAX_AGE_MS).toISOString()).select("id");
  if (formError) throw new Error(`tiktok post form sweep failed: ${formError.message}`);
  return (data ?? []).length + (forms ?? []).length;
}
