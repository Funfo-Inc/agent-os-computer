import "server-only";

import { headObject, listObjects } from "@/lib/r2/client";
import { DRIVE_STORAGE_DEFAULT_GB, DRIVE_STORAGE_OPTIONS_GB } from "@/lib/runtime/plans";
import { supabaseAdmin } from "@/lib/supabase/server";
import { cloudStoragePrefixes, measureCloudStorage } from "./cloud-usage-core";

/** One accounting source for settings, Drive, quota changes and agent reports. */
export async function loadCloudStorage(tenantId: string) {
  const admin = supabaseAdmin();
  const { data: tenant, error } = await admin.from("tenants")
    .select("slug, drive_storage_cap_gb").eq("id", tenantId).single();
  if (error || !tenant) throw new Error("Could not load cloud storage allowance.");
  const allowance = { capGb: tenant.drive_storage_cap_gb ?? DRIVE_STORAGE_DEFAULT_GB, optionsGb: DRIVE_STORAGE_OPTIONS_GB };
  try {
    // Legacy snapshots can live outside today's tenant prefixes. Read their
    // actual sizes too; a null metadata size must not make stored bytes vanish.
    const prefixes = cloudStoragePrefixes(tenantId, tenant.slug);
    const snapshots: { key: string; size: number }[] = [];
    for (let offset = 0;; offset += 500) {
      const { data, error: snapshotError } = await admin.from("tenant_snapshots")
        .select("id, r2_key").eq("tenant_id", tenantId).order("id").range(offset, offset + 499);
      if (snapshotError) throw snapshotError;
      for (const snapshot of data ?? []) {
        if (prefixes.some(prefix => snapshot.r2_key.startsWith(prefix))) continue;
        const object = await headObject(snapshot.r2_key);
        if (object.exists) {
          if (object.contentLength === null) throw new Error("Unknown snapshot size");
          snapshots.push({ key: snapshot.r2_key, size: object.contentLength });
        }
      }
      if ((data?.length ?? 0) < 500) break;
    }
    return { ...allowance, ...await measureCloudStorage(tenantId, tenant.slug, listObjects, snapshots), error: null };
  } catch (error) {
    console.error("[cloud-storage] Could not measure usage", { tenantId, error });
    // Preserve the configured allowance and the rest of the sizing page, but
    // never present a failed/partial measurement as zero usage.
    return { ...allowance, usedBytes: null, breakdown: null, measuredAt: null, error: "Cloud storage usage is temporarily unavailable." };
  }
}
