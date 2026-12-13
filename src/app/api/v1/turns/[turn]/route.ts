import { authorizeClient } from "@/lib/client-api/auth";
import { loadClientTurn, renderClientTurn } from "@/lib/client-api/conversations";
import { clientApiError, clientApiFailure, clientApiJson } from "@/lib/client-api/errors";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

type Params = { params: Promise<{ turn: string }> };

/**
 * A turn as it stands: its state and every reply it has written
 * (docs/client-api.md). For a client that missed events; nothing needs to
 * poll it.
 */
export async function GET(request: Request, { params }: Params) {
  try {
    const authorized = await authorizeClient(request);
    if (!authorized.ok) return authorized.response;
    const found = await loadClientTurn(authorized.admin, authorized.auth, (await params).turn);
    if (!found) return clientApiError(404, "not_found", "No turn with this id.");
    return clientApiJson(await renderClientTurn(authorized.admin, found));
  } catch (error) {
    return clientApiFailure("GET turn", error);
  }
}
