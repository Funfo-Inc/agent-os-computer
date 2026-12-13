import { cloudSharingErrorResponse, pollCloudLink } from "@/lib/local/cloud-sharing";
import { macOwner, NO_STORE } from "@/lib/local/cloud-sharing-route";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Mac edition: has the person approved the link yet. */
export async function POST(): Promise<Response> {
  const owner = await macOwner();
  if (!owner.ok) return owner.response;
  try {
    return Response.json(await pollCloudLink(), { headers: NO_STORE });
  } catch (error) {
    return cloudSharingErrorResponse(error, "Could not poll a link");
  }
}
