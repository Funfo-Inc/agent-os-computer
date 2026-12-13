import { cloudLinkState, cloudSharingErrorResponse, unlinkCloud } from "@/lib/local/cloud-sharing";
import { macOwner, NO_STORE } from "@/lib/local/cloud-sharing-route";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Mac edition: is this Mac linked to a free Agent OS Cloud account for sharing. */
export async function GET(): Promise<Response> {
  const owner = await macOwner();
  if (!owner.ok) return owner.response;
  try {
    return Response.json(await cloudLinkState(), { headers: NO_STORE });
  } catch (error) {
    return cloudSharingErrorResponse(error, "Could not read the link");
  }
}

/** Unlinks this Mac. Files it shared stay up until stopped or the account is deleted. */
export async function DELETE(): Promise<Response> {
  const owner = await macOwner();
  if (!owner.ok) return owner.response;
  try {
    await unlinkCloud();
    return Response.json({ linked: false }, { headers: NO_STORE });
  } catch (error) {
    return cloudSharingErrorResponse(error, "Could not unlink");
  }
}
