import { NextResponse, type NextRequest } from "next/server";

import { isLocalEdition, localRuntimeTarget } from "@/lib/local-edition";
import { localCronAuthorized } from "@/lib/local/cron-auth";
import { recordLocalRuntimeVersion } from "@/lib/local/record-version";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Local edition only: bring the record in line with what is running.
 *
 * `local/up.sh` calls this after every start. In the cloud, the release tools
 * record which version each agent computer runs. Here the agent computer was
 * built from this checkout, so nothing recorded it: this asks the agent
 * computer for its own version and writes it down, which is what Settings →
 * Overview shows.
 *
 * Authorized by the same secret as the timed jobs. Answers 404 elsewhere.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isLocalEdition()) return NextResponse.json({ error: "not found" }, { status: 404 });
  if (!localCronAuthorized(request)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const target = localRuntimeTarget();
  if (!target) return NextResponse.json({ error: "the local agent computer is not configured" }, { status: 500 });

  const { data: runtimeRow } = await supabaseAdmin()
    .from("workspace_runtimes")
    .select("tenant_id, status")
    .eq("tenant_id", target.tenantId)
    .maybeSingle();
  // Before the owner creates the agent computer there is nothing to record.
  if (!runtimeRow) return NextResponse.json({ ok: true, recorded: false });

  const recorded = await recordLocalRuntimeVersion(target.tenantId);
  if (!recorded.ok) return NextResponse.json({ error: recorded.error }, { status: 502 });
  const { version } = recorded;
  return NextResponse.json({ ok: true, recorded: true, version });
}
