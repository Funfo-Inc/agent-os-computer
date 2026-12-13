import { authorizeClient } from "@/lib/client-api/auth";
import { clientApiError, clientApiFailure, clientApiJson } from "@/lib/client-api/errors";
import { loadUsageSummary } from "@/lib/client-api/usage";
import { parseUsageQuery } from "@/lib/client-api/usage-rules";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

/**
 * What the key's agent computers used in a stretch of time: tokens in and
 * out, how much of the input came from the provider's cache, and what that
 * costs at the provider's list price (docs/client-api.md "Usage").
 *
 * `from` and `to` bound it (the last 30 days when left out). `group_by`
 * splits it by `day`, `computer`, `conversation`, `agent`, `author` or
 * `model`; `computer`, `conversation`, `agent` and `author` narrow it. Only
 * replies in the client's own conversations are counted.
 */
export async function GET(request: Request) {
  try {
    const authorized = await authorizeClient(request);
    if (!authorized.ok) return authorized.response;
    const parsed = parseUsageQuery(new URL(request.url).searchParams, new Date());
    if (!parsed.ok) return clientApiError(400, "invalid_request", parsed.message);
    return clientApiJson(await loadUsageSummary(authorized.admin, authorized.auth, parsed.query));
  } catch (error) {
    return clientApiFailure("GET usage", error);
  }
}
