import { NextResponse } from "next/server";

import {
  memberOnboardingEnabled,
  onboardingCaller,
} from "@/lib/onboarding/entry";
import { ensureMemberOnboarding } from "@/lib/onboarding/setup";
import { serializeMemberOnboarding } from "@/lib/onboarding/status";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;
const headers = { "Cache-Control": "no-store" };

export async function POST() {
  const caller = await onboardingCaller();
  if (!caller.ok)
    return NextResponse.json(
      { error: caller.error },
      { status: caller.status, headers },
    );
  if (!memberOnboardingEnabled())
    return NextResponse.json(
      { error: "onboarding_unavailable" },
      { status: 503, headers },
    );
  try {
    const row = await ensureMemberOnboarding(caller);
    return NextResponse.json(
      { onboarding: serializeMemberOnboarding(row) },
      { headers },
    );
  } catch (error) {
    console.error("[onboarding] setup failed", error);
    return NextResponse.json(
      { error: "onboarding_unavailable" },
      { status: 503, headers },
    );
  }
}
