import { NextResponse } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { normalizeLocale } from "@/lib/i18n/locales";
import { listSpecialistDiffs } from "@/lib/specialists/provision";
import { supabaseServer } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 20;

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * GET /api/agents/specialists/updates
 *
 * The diff engine behind the specialist-update UI. For the specialists the
 * caller can manage (their own instances + workspace-shared), returns the
 * field-level diff between each template's CURRENT shipped config and the
 * installed agent's config — which tools/skills the update adds or retires,
 * whether the prompt/name/model changed, and which fields the user customized.
 * No baseline gating: the diff is informational; the user decides what to apply
 * (`.../apply` for instant, `.../reinstall` for CLI). The runtime `specialist_*`
 * tools use the gateway twin at `/api/runtime/specialists/*`.
 */
export async function GET() {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }

  const sb = await supabaseServer();
  const {
    data: { user },
  } = await sb.auth.getUser();
  const viewerLocale = normalizeLocale(user?.user_metadata?.locale);

  try {
    const specialists = await listSpecialistDiffs(tenant.tenantId, {
      ownerUserId: tenant.userId,
      viewerLocale,
    });
    return NextResponse.json(
      { ok: true, specialists, updatesAvailable: specialists.filter((s) => s.updateAvailable).length },
      { status: 200, headers: NO_STORE },
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 502, headers: NO_STORE });
  }
}
