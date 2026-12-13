import { NextResponse } from "next/server";

import { NO_STORE } from "@/lib/api/feed";
import { runtimeFeedError } from "@/lib/api/runtime-feed";
import { scheduleClientEventDeliveryForTurn } from "@/lib/client-api/events";
import { saveTurnUsage } from "@/lib/client-api/usage";
import { scheduleTurnDispatch } from "@/lib/feed/turns/kick";
import { afterTurnReply } from "@/lib/feed/turns/reply-effects";
import { authorizeRuntimeTurn, isUuid, readRuntimePayload } from "@/lib/feed/turns/runtime-auth";
import { completeTurn, returnTurnInputs } from "@/lib/feed/turns/store";
import { translate } from "@/lib/i18n/translate";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

type Params = { params: Promise<{ turnId: string }> };

const OUTCOMES = ["done", "failed", "stopped"] as const;
type Outcome = (typeof OUTCOMES)[number];

/**
 * The adapter's render session for a turn closed: the agent finished, was
 * stopped, or failed. Ending the turn starts the next agent in line, so the
 * dispatcher is kicked right away. Ending an ended turn is a no-op.
 */
export async function POST(request: Request, { params }: Params) {
  const { turnId } = await params;
  const payload = await readRuntimePayload(request);
  const authorized = await authorizeRuntimeTurn(request, payload, turnId);
  if (!authorized.ok) return authorized.response;
  const { turn } = authorized;

  const outcome = payload?.outcome;
  if (typeof outcome !== "string" || !OUTCOMES.includes(outcome as Outcome)) {
    return runtimeFeedError("outcome must be done, failed or stopped", 400);
  }
  const error =
    typeof payload?.error === "string" && payload.error.trim() ? payload.error.trim().slice(0, 2_000) : null;
  // Shown only when the run failed before posting any card; otherwise the
  // card itself carries the error.
  const failureBody =
    outcome === "failed"
      ? translate(turn.locale, "This run didn't finish: {message}", {
          message: (error ?? translate(turn.locale, "unknown error")).slice(0, 400),
        })
      : null;

  // Follow-ups the agent computer accepted into the run but the run never
  // read (it was already finishing, or was stopped): back to undelivered, so
  // ending the turn carries them into a turn of their own instead of losing
  // them.
  const undelivered = Array.isArray(payload?.undelivered) ? payload.undelivered.filter(isUuid).slice(0, 50) : [];

  const admin = supabaseAdmin();
  // The model calls the turn made (agent computers from 0.310.0). Kept before
  // the turn ends, so the event that says it ended carries them; only a turn
  // in a client's conversation keeps any, and keeping them never fails the call.
  if (payload?.usage && turn.surface === "client") await saveTurnUsage(admin, turnId, payload.usage);
  let finish;
  try {
    if (undelivered.length > 0) await returnTurnInputs(admin, turnId, undelivered);
    finish = await completeTurn(admin, { turnId, outcome: outcome as Outcome, error, failureBody });
  } catch (err) {
    return runtimeFeedError(err instanceof Error ? err.message : String(err), 500);
  }
  if (finish.promoted.length > 0 || finish.carried) scheduleTurnDispatch(turn.tenant_id);
  if (finish.changed && outcome === "done") await afterTurnReply(admin, turn);
  // In a client's conversation the ending is an event for the client.
  if (finish.changed) scheduleClientEventDeliveryForTurn(turn);
  return NextResponse.json(finish, { headers: NO_STORE });
}
