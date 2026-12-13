import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

/**
 * Unauthenticated liveness probe for the deployment itself. Reports the
 * commit sha Vercel built so release automation can confirm a specific
 * promotion is live (.github/workflows/release-prod.yml). Deliberately
 * touches no DB and no tenant runtime — it must never wake a sleeping
 * runtime or depend on downstream health.
 */
export function GET() {
  return NextResponse.json(
    {
      ok: true,
      sha: process.env.VERCEL_GIT_COMMIT_SHA ?? null,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
