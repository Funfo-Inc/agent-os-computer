import { cloudSharingErrorResponse, startCloudLink } from "@/lib/local/cloud-sharing";
import { macOwner, NO_STORE } from "@/lib/local/cloud-sharing-route";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Mac edition: start linking this Mac. The page opens the returned cloud page to approve it. */
export async function POST(request: Request): Promise<Response> {
  const owner = await macOwner();
  if (!owner.ok) return owner.response;
  try {
    return Response.json(await startCloudLink(new URL(request.url).searchParams.get("profile") === "1"), { status: 201, headers: NO_STORE });
  } catch (error) {
    return cloudSharingErrorResponse(error, "Could not start a link");
  }
}
