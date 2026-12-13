import { authorizeClient } from "@/lib/client-api/auth";
import { cancelClientTurn, loadClientTurn, renderClientTurn } from "@/lib/client-api/conversations";
import { clientApiError, clientApiFailure, clientApiJson } from "@/lib/client-api/errors";
import { scheduleClientEventDelivery } from "@/lib/client-api/events";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

type Params = { params: Promise<{ turn: string }> };

/**
 * Stop a turn (docs/client-api.md). What the agent already wrote stays, and
 * `turn.cancelled` follows as an event. 409 when the turn had already ended.
 */
export async function POST(request: Request, { params }: Params) {
  try {
    const authorized = await authorizeClient(request);
    if (!authorized.ok) return authorized.response;
    const { admin, auth } = authorized;
    const found = await loadClientTurn(admin, auth, (await params).turn);
    if (!found) return clientApiError(404, "not_found", "No turn with this id.");
    if (!(await cancelClientTurn(admin, found))) {
      return clientApiError(409, "turn_ended", "This turn has already ended.");
    }
    scheduleClientEventDelivery(found.conversation.id);
    const stopped = await loadClientTurn(admin, auth, (await params).turn);
    return clientApiJson(await renderClientTurn(admin, stopped ?? found));
  } catch (error) {
    return clientApiFailure("POST cancel", error);
  }
}
