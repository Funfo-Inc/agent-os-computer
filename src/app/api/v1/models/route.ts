import { authorizeClient } from "@/lib/client-api/auth";
import { clientApiFailure, clientApiJson } from "@/lib/client-api/errors";
import { listPublicModelPrices } from "@/lib/client-api/usage-rules";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

/**
 * The prices every reply's cost is worked out with: the providers' list
 * prices, in USD per million tokens (docs/client-api.md "Usage"). A model
 * that is not here has no price with us, and usage on it reports no cost.
 */
export async function GET(request: Request) {
  try {
    const authorized = await authorizeClient(request);
    if (!authorized.ok) return authorized.response;
    return clientApiJson(listPublicModelPrices());
  } catch (error) {
    return clientApiFailure("GET models", error);
  }
}
