import "server-only";

import {
  imageRefsMatch,
  imageRowToInput,
  type RuntimeImageInput,
} from "@/lib/api/runtime-images-shared";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { RuntimeImageRow } from "@/lib/supabase/types";

export { imageRowToInput };
export type { RuntimeImageInput };

export async function getLatestRuntimeImage(
  channel = "stable",
): Promise<RuntimeImageRow | null> {
  const { data, error } = await supabaseAdmin()
    .from("runtime_images")
    .select("*")
    .eq("channel", channel)
    .eq("is_latest", true)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data ?? null) as RuntimeImageRow | null;
}

export async function upsertRuntimeImageLatest(
  input: RuntimeImageInput,
): Promise<RuntimeImageRow> {
  const channel = input.channel ?? "stable";
  const admin = supabaseAdmin();
  const { error: clearError } = await admin
    .from("runtime_images")
    .update({ is_latest: false })
    .eq("channel", channel)
    .eq("is_latest", true)
    .neq("version", input.version);
  if (clearError) throw new Error(clearError.message);

  const { data, error } = await admin
    .from("runtime_images")
    .upsert(
      {
        version: input.version,
        image_ref: input.imageRef,
        digest: input.digest ?? null,
        git_sha: input.gitSha ?? null,
        channel,
        is_latest: true,
        // Every registration (re-)enters the rollout at wave 0: the fleet
        // auto-update cron applies it to canary tenants first and promotes
        // to 'fleet' after the soak window (docs/plans/fleet-auto-update.md).
        // Manual "Update to latest" ignores waves by design.
        rollout_stage: "canary",
        rollout_stage_at: new Date().toISOString(),
      },
      { onConflict: "version" },
    )
    .select("*")
    .single();
  if (error || !data) throw new Error(error?.message ?? "runtime image upsert failed");
  return data as RuntimeImageRow;
}

export async function markWorkspaceRuntimeImageDeployed(input: {
  tenantId: string;
  image: RuntimeImageInput;
  deployedAt?: string;
}): Promise<void> {
  const now = new Date().toISOString();
  const admin = supabaseAdmin();
  // The ref the tenant ran before this deploy is the rollback pointer the
  // fleet rollout's health gate redeploys on failure. Read-then-write (not
  // atomic) is fine here: deploys for one tenant are serialized by the
  // update route / rollout cron, and a lost prev-ref only degrades rollback
  // to manual.
  const { data: current } = await admin
    .from("workspace_runtimes")
    .select("runtime_image_ref")
    .eq("tenant_id", input.tenantId)
    .maybeSingle();
  const prevRef = current?.runtime_image_ref ?? null;
  const { error } = await admin
    .from("workspace_runtimes")
    .update({
      runtime_image_ref: input.image.imageRef,
      runtime_image_digest: input.image.digest ?? null,
      runtime_image_deployed_at: input.deployedAt ?? now,
      ...(prevRef && !imageRefsMatch(prevRef, input.image.imageRef)
        ? { runtime_image_prev_ref: prevRef }
        : {}),
      runtime_update_status: "success",
      runtime_update_started_at: null,
      runtime_update_finished_at: now,
      runtime_update_error: null,
      updated_at: now,
    })
    .eq("tenant_id", input.tenantId);
  if (error) throw new Error(error.message);
}
