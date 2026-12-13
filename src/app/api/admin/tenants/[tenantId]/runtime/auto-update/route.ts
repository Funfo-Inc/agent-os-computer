import { NextResponse } from "next/server";
import { z } from "zod";

import { NO_STORE_HEADERS, jsonError, requireTenantRuntime } from "@/lib/api/tenant-route-guard";
import { runtimeProviderCan, runtimeProvidersThatCan } from "@/lib/runtime/driver-registry";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { TablesUpdate } from "@/lib/supabase/types";
import {
  isMissingUpdateWindowColumn,
  readUpdateWindow,
  updateWindowSchema,
  type UpdateWindow,
} from "@/lib/runtime/update-window";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

type Context = { params: Promise<{ tenantId: string }> };
const settingsSchema = z.object({
  autoUpdateEnabled: z.boolean().optional(),
  // null = any time; see update-window.ts.
  updateWindow: updateWindowSchema.nullable().optional(),
}).strict().refine((value) => value.autoUpdateEnabled !== undefined || value.updateWindow !== undefined);

type WindowRead = { supported: boolean; window: UpdateWindow | null } | { error: string };

/**
 * The update hours, read on their own: until the column's migration is
 * applied, the rest of the setting keeps working and the hours are just
 * unavailable.
 */
async function readWindow(tenantId: string): Promise<WindowRead> {
  const { data, error } = await supabaseAdmin()
    .from("workspace_runtimes")
    .select("auto_update_window")
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (isMissingUpdateWindowColumn(error)) return { supported: false, window: null };
  if (error) return { error: error.message };
  return { supported: true, window: readUpdateWindow(data?.auto_update_window) };
}

function settingsBody(
  row: { runtime_provider?: string; image_pinned: boolean; runtime_update_status: string },
  hours: { supported: boolean; window: UpdateWindow | null },
) {
  return {
    supported: row.runtime_provider === undefined || runtimeProviderCan(row.runtime_provider, "update"),
    autoUpdateEnabled: !row.image_pinned,
    updateStatus: row.runtime_update_status,
    updateWindowSupported: hours.supported,
    updateWindow: hours.window,
  };
}

/** Metadata only: reading or changing the policy never wakes or redeploys the computer. */
export async function GET(_request: Request, { params }: Context) {
  const { tenantId } = await params;
  const guard = await requireTenantRuntime(tenantId, "member");
  if (!guard.ok) return guard.response;

  const { data, error } = await supabaseAdmin()
    .from("workspace_runtimes")
    .select("runtime_provider, image_pinned, runtime_update_status")
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (error) return jsonError(error.message, 500);
  if (!data) return jsonError("agent computer is not provisioned", 409);
  const hours = await readWindow(tenantId);
  if ("error" in hours) return jsonError(hours.error, 500);
  return NextResponse.json(settingsBody(data, hours), { headers: NO_STORE_HEADERS });
}

export async function PUT(request: Request, { params }: Context) {
  const { tenantId } = await params;
  const guard = await requireTenantRuntime(tenantId, "admin");
  if (!guard.ok) return guard.response;
  const parsed = settingsSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    const windowIssue = parsed.error.issues.find((issue) => issue.path[0] === "updateWindow");
    return jsonError(windowIssue?.message && windowIssue.code === "custom"
      ? windowIssue.message
      : "Choose whether automatic updates are on or off.", 400);
  }

  // Preserve every other field, including a rollback's failure details. An
  // update already claimed by the rollout can finish; subsequent claims must
  // observe this pin. Explicit manual updates also keep the chosen policy.
  const patch: TablesUpdate<"workspace_runtimes"> = { updated_at: new Date().toISOString() };
  if (parsed.data.autoUpdateEnabled !== undefined) patch.image_pinned = !parsed.data.autoUpdateEnabled;
  if (parsed.data.updateWindow !== undefined) patch.auto_update_window = parsed.data.updateWindow;
  const { data, error } = await supabaseAdmin()
    .from("workspace_runtimes")
    .update(patch)
    .eq("tenant_id", tenantId)
    .in("runtime_provider", runtimeProvidersThatCan("update"))
    .select("image_pinned, runtime_update_status")
    .maybeSingle();
  if (isMissingUpdateWindowColumn(error)) {
    return jsonError("Update hours are not available yet. Try again later.", 409);
  }
  if (error) return jsonError(error.message, 500);
  if (!data) return jsonError("Automatic updates are not available for this agent computer.", 409);
  const hours = parsed.data.updateWindow !== undefined
    ? { supported: true, window: parsed.data.updateWindow }
    : await readWindow(tenantId);
  if ("error" in hours) return jsonError(hours.error, 500);
  return NextResponse.json(settingsBody(data, hours), { headers: NO_STORE_HEADERS });
}
