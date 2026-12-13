import { NextResponse } from "next/server";

import { NO_STORE } from "@/lib/api/feed";
import { runtimeFeedError } from "@/lib/api/runtime-feed";
import { scheduleClientEventDeliveryForTurn } from "@/lib/client-api/events";
import { MAX_DISCUSSION_MESSAGE_CHARS } from "@/lib/discussion/message-limits";
import { authorizeRuntimeTurn, isUuid, readRuntimePayload } from "@/lib/feed/turns/runtime-auth";
import { putTurnMessage } from "@/lib/feed/turns/store";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/types";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

type Params = { params: Promise<{ turnId: string }> };

/** A card is steps, a status line and buttons; the reply text travels in `body`. */
const MAX_CARD_CHARS = 64 * 1024;

/**
 * Post or rewrite one of a turn's live cards. The adapter picks `messageId`,
 * so a retried frame rewrites the same message instead of adding one. `final`
 * marks the card's last write. 409 once the turn has ended: the run should
 * stop writing.
 */
export async function POST(request: Request, { params }: Params) {
  const { turnId } = await params;
  const payload = await readRuntimePayload(request);
  const authorized = await authorizeRuntimeTurn(request, payload, turnId);
  if (!authorized.ok) return authorized.response;

  const messageId = payload?.messageId;
  if (!isUuid(messageId)) return runtimeFeedError("messageId must be a UUID", 400);
  if (typeof payload?.body !== "string") return runtimeFeedError("body is required", 400);
  const body = payload.body;
  if (body.length > MAX_DISCUSSION_MESSAGE_CHARS) {
    return runtimeFeedError(`body is longer than ${MAX_DISCUSSION_MESSAGE_CHARS} characters`, 413);
  }
  const card = payload.card ?? null;
  if (card !== null && (typeof card !== "object" || Array.isArray(card))) {
    return runtimeFeedError("card must be an object", 400);
  }
  if (card !== null && JSON.stringify(card).length > MAX_CARD_CHARS) {
    return runtimeFeedError("card is too large", 413);
  }

  try {
    const result = await putTurnMessage(supabaseAdmin(), {
      turnId,
      messageId,
      body,
      card: card as Json | null,
      final: payload.final === true,
    });
    if (!result.ok) {
      return NextResponse.json(
        { error: "turn has ended", turn_status: result.turn_status },
        { status: 409, headers: NO_STORE },
      );
    }
    // In a client's conversation every frame is an event for the client.
    scheduleClientEventDeliveryForTurn(authorized.turn);
    return NextResponse.json({ message: result.message, turn_status: result.turn_status }, { headers: NO_STORE });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/belongs to another turn/.test(message)) return runtimeFeedError("messageId belongs to another turn", 409);
    return runtimeFeedError(message, 500);
  }
}
