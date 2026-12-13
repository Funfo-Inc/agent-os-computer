import { NextResponse } from "next/server";

import { NO_STORE } from "@/lib/api/feed";
import { runtimeFeedError } from "@/lib/api/runtime-feed";
import { authorizeRuntimeTurn, isUuid, readRuntimePayload } from "@/lib/feed/turns/runtime-auth";
import { splitTurn } from "@/lib/feed/turns/store";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

type Params = { params: Promise<{ turnId: string }> };

/**
 * A follow-up delivered to redirect a running turn found the agent's thread
 * idle: the run had just ended, so the agent computer started a new run for
 * it. This ends the old turn and answers the turn the new run belongs to,
 * which the adapter then writes its cards and heartbeats against.
 */
export async function POST(request: Request, { params }: Params) {
  const { turnId } = await params;
  const payload = await readRuntimePayload(request);
  const authorized = await authorizeRuntimeTurn(request, payload, turnId);
  if (!authorized.ok) return authorized.response;
  const messageId = payload?.messageId;
  if (!isUuid(messageId)) return runtimeFeedError("messageId must be a UUID", 400);
  try {
    const nextTurnId = await splitTurn(supabaseAdmin(), turnId, messageId);
    return NextResponse.json({ turnId: nextTurnId }, { headers: NO_STORE });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/turn input not found/.test(message)) return runtimeFeedError("message is not part of this turn", 404);
    return runtimeFeedError(message, 500);
  }
}
