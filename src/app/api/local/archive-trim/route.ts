import { NextResponse, type NextRequest } from "next/server";

import { isLocalEdition } from "@/lib/local-edition";
import { trimLocalArchives } from "@/lib/local/archive-trim";
import { localCronAuthorized } from "@/lib/local/cron-auth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * Local edition only: keep archived traces and run logs inside their size
 * limit by deleting the oldest days (`src/lib/local/archive-trim.ts`).
 *
 * `local/clock.sh` calls this after the two archive jobs. Authorized by the
 * timed-job secret. Answers 404 anywhere but a local edition, where archives
 * are kept.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isLocalEdition()) return NextResponse.json({ error: "not found" }, { status: 404 });
  if (!localCronAuthorized(request)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    const result = await trimLocalArchives();
    if (!result.ok) return NextResponse.json(result, { status: 409 });
    return NextResponse.json({ ...result, ok: result.errors.length === 0 });
  } catch (err) {
    return NextResponse.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
