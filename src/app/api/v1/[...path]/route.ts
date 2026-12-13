import { clientApiError } from "@/lib/client-api/errors";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

/**
 * Everything under `/api/v1` that is not a route: answered in the API's own
 * error shape (docs/client-api.md), so a client's error handling never meets
 * an HTML page.
 */
function notFound() {
  return clientApiError(404, "not_found", "No such endpoint in this version of the API.");
}

export const GET = notFound;
export const POST = notFound;
export const PUT = notFound;
export const PATCH = notFound;
export const DELETE = notFound;
