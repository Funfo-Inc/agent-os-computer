import { NextResponse, type NextRequest } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { ensureTenantRuntimeReady, invalidateTenantRuntimeCache } from "@/lib/runtime/client";
import { runtimeProviderCan } from "@/lib/runtime/driver-registry";
import { runtimeIdleMinutes } from "@/lib/runtime/idle";
import { readSleepChannelImpact } from "@/lib/runtime/sleep-channel-impact";
import { sleepScheduleSchema, sleepSettingsSchema, shouldKeepRuntimeAwake } from "@/lib/runtime/sleep-schedule";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
// Disabling auto-sleep (going always-on) wakes a scaled-to-zero runtime, which
// is a cold start (scale 0→1 + image boot + health) — allow time for it.
export const maxDuration = 200;

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * Owner/admin sleep policy: idle (true + null), working hours (true + schedule),
 * or always-on (false). Existing boolean-only clients retain the two-mode API.
 * Saves during a keep-awake window wake immediately; the five-minute idle sweep
 * handles future boundaries. Outside hours uses the ordinary idle/busy guards.
 */
async function readAutoSleep(tenantId: string) {
  const { data, error } = await supabaseAdmin()
    .from("workspace_runtimes")
    .select("auto_sleep_enabled, auto_sleep_schedule, runtime_provider")
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const schedule = data?.auto_sleep_schedule == null
    ? null : sleepScheduleSchema.parse(data.auto_sleep_schedule);
  return {
    autoSleepEnabled: data?.auto_sleep_enabled !== false,
    schedule,
    scheduleSupported: runtimeProviderCan(data?.runtime_provider, "sleep") && runtimeIdleMinutes() > 0,
    idleMinutes: runtimeIdleMinutes(),
  };
}

export async function GET(): Promise<Response> {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }
  try {
    const [settings, channelImpact] = await Promise.all([
      readAutoSleep(tenant.tenantId), readSleepChannelImpact(tenant),
    ]);
    return NextResponse.json({ ...settings, channelImpact }, { headers: NO_STORE });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500, headers: NO_STORE },
    );
  }
}

export async function PUT(request: NextRequest): Promise<Response> {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }
  // Always-on changes the runtime's cost profile, so restrict it to owners/admins.
  if (tenant.role !== "owner" && tenant.role !== "admin") {
    return NextResponse.json(
      { error: "Only an agent computer owner or admin can change sleep settings." },
      { status: 403, headers: NO_STORE },
    );
  }

  let body: unknown = null;
  try {
    body = await request.json();
  } catch {
    body = null;
  }
  const parsed = sleepSettingsSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid sleep settings. Check the days, hours, and time zone." },
      { status: 400, headers: NO_STORE },
    );
  }
  const { autoSleepEnabled: enabled, schedule } = parsed.data;
  try {
    const current = await readAutoSleep(tenant.tenantId);
    if (schedule && !current.scheduleSupported) {
      return NextResponse.json(
        { error: "Working hours are not available for this agent computer." },
        { status: 400, headers: NO_STORE },
      );
    }
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500, headers: NO_STORE });
  }

  const { data, error } = await supabaseAdmin()
    .from("workspace_runtimes")
    .update({ auto_sleep_enabled: enabled, auto_sleep_schedule: schedule })
    .eq("tenant_id", tenant.tenantId)
    .select("tenant_id")
    .maybeSingle();
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  }
  if (!data) {
    return NextResponse.json({ error: "Agent computer not found." }, { status: 404, headers: NO_STORE });
  }
  invalidateTenantRuntimeCache(tenant.tenantId);

  // Going always-on or saving inside working hours: wake now, not on the next
  // request or the cron reconcile. The flag is already saved, so a wake failure
  // is reported but does not roll back the setting.
  let woke = false;
  if (shouldKeepRuntimeAwake(enabled, schedule)) {
    try {
      const transport = await ensureTenantRuntimeReady(tenant.tenantId);
      woke = transport.woke;
    } catch (err) {
      return NextResponse.json(
        {
          autoSleepEnabled: enabled,
          schedule,
          woke: false,
          wakeError: err instanceof Error ? err.message : String(err),
        },
        { headers: NO_STORE },
      );
    }
  }

  return NextResponse.json({ autoSleepEnabled: enabled, schedule, woke }, { headers: NO_STORE });
}
