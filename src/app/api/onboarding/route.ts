import { NextResponse } from "next/server";

import {
  memberOnboardingEnabled,
  onboardingCaller,
} from "@/lib/onboarding/entry";
import { getMemberOnboarding } from "@/lib/onboarding/setup";
import { serializeMemberOnboarding } from "@/lib/onboarding/status";
import { reconcileOnboardingWorkbook } from "@/lib/onboarding/workbook";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;
const headers = { "Cache-Control": "no-store" };

export async function GET() {
  const caller = await onboardingCaller();
  if (!caller.ok)
    return NextResponse.json(
      { error: caller.error },
      { status: caller.status, headers },
    );
  if (!memberOnboardingEnabled())
    return NextResponse.json(
      { enabled: false, autoEnsure: false, onboarding: null },
      { headers },
    );
  try {
    let row = await getMemberOnboarding({
      tenantId: caller.tenantId,
      userId: caller.userId,
    });
    if (row) row = await reconcileOnboardingWorkbook(row);
    return NextResponse.json(
      {
        enabled: true,
        autoEnsure: !!row && !["completed", "dismissed"].includes(row.step),
        onboarding: row ? serializeMemberOnboarding(row) : null,
      },
      { headers },
    );
  } catch (error) {
    console.error("[onboarding] status unavailable", error);
    return NextResponse.json(
      { error: "onboarding_unavailable" },
      { status: 503, headers },
    );
  }
}
