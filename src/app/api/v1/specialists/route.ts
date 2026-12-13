import { authorizeClient } from "@/lib/client-api/auth";
import { clientApiError, clientApiFailure, clientApiJson } from "@/lib/client-api/errors";
import { appOrigin } from "@/lib/client-api/events";
import { CLIENT_LOCALES, type ClientLocale } from "@/lib/client-api/request";
import { listPublicSpecialists } from "@/lib/client-api/specialists";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

/**
 * The pre-built agents a client can add to an agent computer: the
 * specialists of the Talent pool, without the two coding ones
 * (docs/client-api.md). `?locale=` picks the
 * language of the names and descriptions; `ja` when it is left out, as for a
 * new agent computer.
 */
export async function GET(request: Request) {
  try {
    const authorized = await authorizeClient(request);
    if (!authorized.ok) return authorized.response;
    const asked = new URL(request.url).searchParams.get("locale");
    if (asked !== null && !CLIENT_LOCALES.includes(asked as ClientLocale)) {
      return clientApiError(400, "invalid_request", `locale must be one of ${CLIENT_LOCALES.join(", ")}.`);
    }
    return clientApiJson({ specialists: listPublicSpecialists((asked as ClientLocale | null) ?? "ja", appOrigin()) });
  } catch (error) {
    return clientApiFailure("GET specialists", error);
  }
}
