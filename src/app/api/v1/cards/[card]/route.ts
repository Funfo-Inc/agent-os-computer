import { authorizeClient } from "@/lib/client-api/auth";
import { readClientCard } from "@/lib/client-api/cards";
import { clientApiError, clientApiFailure, clientApiJson } from "@/lib/client-api/errors";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

type Params = { params: Promise<{ card: string }> };

/** A connect card as it stands: still open, or completed (docs/client-api.md). */
export async function GET(request: Request, { params }: Params) {
  try {
    const authorized = await authorizeClient(request);
    if (!authorized.ok) return authorized.response;
    const card = await readClientCard(authorized.admin, authorized.auth, (await params).card);
    if (!card) return clientApiError(404, "not_found", "No such card.");
    return clientApiJson(card);
  } catch (error) {
    return clientApiFailure("GET card", error);
  }
}
