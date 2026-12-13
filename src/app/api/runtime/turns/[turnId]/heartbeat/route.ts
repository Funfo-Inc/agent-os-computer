import { NextResponse } from "next/server";

import { NO_STORE } from "@/lib/api/feed";
import { runtimeFeedError } from "@/lib/api/runtime-feed";
import { authorizeRuntimeTurn, readRuntimePayload } from "@/lib/feed/turns/runtime-auth";
import { heartbeatTurn } from "@/lib/feed/turns/store";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

type Params = { params: Promise<{ turnId: string }> };

/**
 * The `agentos` adapter's proof of life for a group turn between card frames
 * (a long tool call can post nothing for minutes). Answers the turn's status:
 * anything but `working` means the run should stop writing, because someone
 * pressed Stop or the turn already ended.
 */
export async function POST(request: Request, { params }: Params) {
  const { turnId } = await params;
  const payload = await readRuntimePayload(request);
  const authorized = await authorizeRuntimeTurn(request, payload, turnId);
  if (!authorized.ok) return authorized.response;
  try {
    const status = await heartbeatTurn(supabaseAdmin(), turnId);
    return NextResponse.json({ status }, { headers: NO_STORE });
  } catch (error) {
    return runtimeFeedError(error instanceof Error ? error.message : String(error), 500);
  }
}
