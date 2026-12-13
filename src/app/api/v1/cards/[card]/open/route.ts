import { authorizeClient } from "@/lib/client-api/auth";
import { openClientCard } from "@/lib/client-api/cards";
import { clientApiError, clientApiFailure, clientApiJson } from "@/lib/client-api/errors";
import { CLIENT_REQUEST_MAX_BYTES, parseOpenCard } from "@/lib/client-api/request";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 60;

type Params = { params: Promise<{ card: string }> };

/**
 * A person pressed a connect card: the address to open for them
 * (docs/client-api.md). One link per press, good for 15 minutes. The client
 * decides who may press; the link needs no Agent OS account.
 */
export async function POST(request: Request, { params }: Params) {
  try {
    const authorized = await authorizeClient(request);
    if (!authorized.ok) return authorized.response;
    const raw = await request.text();
    if (Buffer.byteLength(raw, "utf8") > CLIENT_REQUEST_MAX_BYTES) {
      return clientApiError(413, "too_large", `The request is larger than ${CLIENT_REQUEST_MAX_BYTES} bytes.`);
    }
    let json: unknown = null;
    if (raw.trim()) {
      try {
        json = JSON.parse(raw);
      } catch {
        return clientApiError(400, "invalid_request", "The request body must be JSON.");
      }
    }
    const parsed = parseOpenCard(json);
    if (!parsed.ok) return clientApiError(parsed.status, parsed.code, parsed.message);

    const opened = await openClientCard(authorized.admin, authorized.auth, (await params).card, parsed.user);
    if (!opened.ok) {
      return opened.reason === "closed"
        ? clientApiError(409, "card_closed", "This card is already completed.")
        : clientApiError(404, "not_found", "No such card.");
    }
    return clientApiJson({ card: opened.card, url: opened.url, expires_at: opened.expires_at, sign_in: opened.sign_in });
  } catch (error) {
    return clientApiFailure("POST card open", error);
  }
}
